import { dbNow, many, one, systemQuery, systemTx, type Queryable } from "../db";
import { createT, isLocale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { emailWanted, liveEmailSender } from "./email-service";

// Emails about accounts: confirm an address, reset a password, invitations, notices to owners.
//
// While email is simulated they land in the local test inbox (dev_outbox, visible at /dev/inbox when
// TAMDAN_DEV_TOOLS=1). With real email on (email-service.ts) they wait in mail_queue and go out right
// after the current response, so the time a page takes never shows whether an account exists.

export interface Mail {
  to: string;
  /** Message keys. */
  subject: string;
  body: string;
  params?: Record<string, string>;
  link?: string | null;
  /** For someone without an account. Otherwise the account's own language counts. */
  locale?: string;
  /** Of no use after this. */
  hours?: number;
}

/** The same email to the same address at most this often in an hour, so nobody can flood a stranger. */
const SAME_PER_HOUR = 5;
const RETRY_MINUTES = [1, 5, 30, 120, 240];
const LEASE_SECONDS = 60;

/** Write an email in the caller's transaction. It is sent only when that is saved. */
export async function queueMail(tx: Queryable, m: Mail): Promise<void> {
  const to = m.to.trim().toLowerCase();
  const params = JSON.stringify(m.params ?? {});
  // Addresses ending in .test belong to nobody: they are the demo people.
  if (!emailWanted() || to.endsWith(".test")) {
    await tx.query("insert into dev_outbox (to_email, subject, body, link, params) values ($1,$2,$3,$4,$5)", [to, m.subject, m.body, m.link ?? null, params]);
    return;
  }
  const same = await one<{ n: number }>(tx, "select count(*)::int as n from mail_queue where to_email=$1 and subject=$2 and created_at > now() - interval '1 hour'", [to, m.subject]);
  if (same!.n >= SAME_PER_HOUR) return;
  const u = await one<{ locale: string }>(tx, "select locale from users where lower(email)=$1", [to]);
  const locale = [u?.locale, m.locale].find(isLocale) ?? "en";
  await tx.query("insert into mail_queue (to_email, locale, subject, body, params, link, give_up_at) values ($1,$2,$3,$4,$5,$6, now() + make_interval(hours => $7))", [to, locale, m.subject, m.body, params, m.link ?? null, m.hours ?? 24]);
  await sendSoon();
}

export async function sendMail(to: string, subject: string, body: string, link?: string, more: Pick<Mail, "params" | "locale" | "hours"> = {}) {
  await systemTx((tx) => queueMail(tx, { to, subject, body, link, ...more }));
}

async function sendSoon() {
  try {
    const { after } = await import("next/server");
    after(async () => {
      try {
        await sendQueuedMail();
      } catch (e) {
        console.error("[email] sending failed:", (e as Error)?.name);
      }
    });
  } catch {
    // Not in a request: the next run of the worker sends it.
  }
}

interface Waiting {
  id: string;
  to_email: string;
  locale: string;
  subject: string;
  body: string;
  params: Record<string, string>;
  link: string | null;
  attempts: number;
  late: boolean;
}

/** Send what is due, for at most `ms`. Safe to run from several processes at once. `now` is for tests. */
export async function sendQueuedMail({ ms = 25_000, now: at }: { ms?: number; now?: Date } = {}): Promise<void> {
  const sender = liveEmailSender();
  if (!sender) return;
  const began = Date.now();
  while (Date.now() - began < ms) {
    const now = at ?? (await dbNow());
    // One at a time, so that a stopped server holds up a single email.
    const [m] = await systemTx((tx) =>
      many<Waiting>(
        tx,
        `update mail_queue set attempts=attempts+1, lease_until=$1::timestamptz + make_interval(secs => ${LEASE_SECONDS})
          where id = (select id from mail_queue where status='waiting' and next_attempt_at <= $1 and (lease_until is null or lease_until < $1)
                       order by next_attempt_at, created_at limit 1 for update skip locked)
          returning id, to_email, locale, subject, body, params, link, attempts, give_up_at < $1 as late`,
        [now],
      ),
    );
    if (!m) return;
    const locale = isLocale(m.locale) ? m.locale : "en";
    const t = createT(messagesFor(locale));
    const res = m.late
      ? ({ outcome: "permanent", reason: "too_late" } as const)
      : await sender.send({ idempotencyKey: m.id, attempt: m.attempts, channel: "email", to: m.to_email, subject: t(m.subject, m.params), body: `${t(m.body, m.params)}\n\n${t("mail.why")}`, link: m.link, locale });
    if (res.outcome === "accepted" || res.outcome === "permanent")
      await systemQuery("update mail_queue set status=$2, reason=$3, link=null, lease_until=null, finished_at=now() where id=$1 and status='waiting'", [m.id, res.outcome === "accepted" ? "sent" : "failed", res.outcome === "accepted" ? null : res.reason]);
    else
      await systemQuery("update mail_queue set reason=$2, lease_until=null, next_attempt_at=$3 where id=$1 and status='waiting'", [m.id, res.reason, new Date(now.getTime() + RETRY_MINUTES[Math.min(m.attempts, RETRY_MINUTES.length) - 1] * 60_000)]);
  }
}

/** The privacy page promises these 30 days. */
export async function tidyMail(): Promise<void> {
  await systemQuery("delete from mail_queue where created_at < now() - interval '30 days'");
}

export function appUrl(path: string): string {
  const base = (process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")).replace(/\/$/, "");
  return base + path;
}

export function devToolsEnabled(): boolean {
  return process.env.TAMDAN_DEV_TOOLS === "1" && process.env.NODE_ENV !== "production";
}
