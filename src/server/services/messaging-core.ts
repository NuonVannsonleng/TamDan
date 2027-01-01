// Delivery engine for email, opt-in phone messages and Telegram (phase 4). Workflows never send anything
// themselves: they write a batch inside their own transaction, and deliverDue() sends it afterwards.
//
// Why a retry can't duplicate a message:
//  1. A batch has a request key, so repeating "send" returns the first batch.
//  2. A person has one delivery per batch and channel, and an address appears once per batch.
//  3. A delivery is claimed under a row lock before sending, so two workers can't send it together.
//  4. Its id is the idempotency key given to the provider, so a repeat after a lost response is
//     recognised. A provider that can't do that gets no automatic retry: the delivery becomes
//     "uncertain" and a person decides.
//  5. A sent delivery never goes back to the queue.
import { createHash } from "node:crypto";
import { dbNow, many, one, systemQuery, systemTx, type Queryable } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { moduleWritable, type WorkspaceCtx } from "../access/context";
import { appUrl } from "../auth/mail";
import { emailWanted, liveEmailSender } from "../auth/email-service";
import { createT, isLocale, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import type { Audience } from "./announcements";
import { forgetChat, liveTelegramSender, telegramMode } from "./telegram";

export const CHANNELS = ["email", "message", "telegram"] as const;
export type Channel = (typeof CHANNELS)[number];
/** The channels an institution can use on this server. */
export const channelsOf = (i: { is_demo: boolean }): Channel[] => CHANNELS.filter((c) => c !== "telegram" || telegramMode(i.is_demo) !== null);
export type DeliveryStatus = "queued" | "sending" | "sent" | "failed" | "uncertain" | "skipped" | "cancelled";

/** Attempts made automatically; after the last one the delivery is "failed" and waits for a person. */
export const MAX_ATTEMPTS = 5;
/** Minutes to wait after attempt 1, 2, 3 and 4. */
const BACKOFF_MINUTES = [1, 5, 30, 120];
const LEASE_SECONDS = 120;

// ───────────── Provider ─────────────

export interface OutgoingMessage {
  idempotencyKey: string;
  attempt: number;
  channel: Channel;
  to: string;
  subject: string;
  body: string;
  link: string | null;
  /** The reader's language. Only the designed email uses it. */
  locale?: Locale;
}
/** temporary: try again later. permanent: this address or message is refused. unknown: no answer. */
export type SendResult =
  | { outcome: "accepted"; ref: string }
  | { outcome: "temporary" | "permanent" | "unknown"; reason: string };

export interface DeliveryProvider {
  name: string;
  /** Recognises a repeated idempotencyKey and does not deliver it again. */
  idempotent: boolean;
  /** Nothing leaves TamDan. Screens must say so. */
  simulated: boolean;
  send(m: OutgoingMessage): Promise<SendResult>;
}

/**
 * SIMULATED PROVIDER. Writes to the local test inbox (dev_outbox); nothing is sent outside TamDan.
 * Special addresses imitate failures so they can be seen and tested:
 *   email "…+bounce@…" / phone ending 0001   refused for good
 *   email "…+slow@…"   / phone ending 0002   unavailable for the first two attempts
 *   email "…+lost@…"   / phone ending 0003   delivered, but the first answer is lost
 */
export const simulatedProvider: DeliveryProvider = {
  name: "simulated",
  idempotent: true,
  simulated: true,
  async send(m) {
    const is = (tag: string, digits: string) => (m.channel === "email" ? m.to.includes(`+${tag}@`) : m.to.endsWith(digits));
    if (is("bounce", "0001")) return { outcome: "permanent", reason: "address_rejected" };
    if (is("slow", "0002") && m.attempt <= 2) return { outcome: "temporary", reason: "provider_unavailable" };
    await systemQuery(
      "insert into dev_outbox (to_email, subject, body, link, channel, idempotency_key) values ($1,$2,$3,$4,$5,$6) on conflict (idempotency_key) do nothing",
      [m.to.toLowerCase(), m.subject, m.body, m.link, m.channel, m.idempotencyKey],
    );
    if (is("lost", "0003") && m.attempt === 1) return { outcome: "unknown", reason: "no_response" };
    return { outcome: "accepted", ref: `sim-${createHash("sha256").update(m.idempotencyKey).digest("hex").slice(0, 12)}` };
  },
};

/** For phone messages, and for email while that is off. A real one needs the owner's authorization and credentials. */
export function currentProvider(): DeliveryProvider {
  return simulatedProvider;
}
/** Real providers that can't recognise a repeated message. */
const NOT_IDEMPOTENT = ["telegram"];

/** True when an institution's emails really leave TamDan. */
export const emailIsReal = (isDemo: boolean) => !isDemo && !!liveEmailSender();

// ───────────── Who can be reached ─────────────

export type SkipReason = "email_unverified" | "email_off" | "message_not_opted_in" | "telegram_not_connected" | "same_address" | "no_access" | "module_off";

interface Contact {
  user_id: string;
  email: string;
  verified: boolean;
  locale: Locale;
  email_enabled: boolean;
  message_enabled: boolean;
  message_address: string | null;
  telegram_chat_id: string | null;
  active: boolean;
}

const CONTACT_SQL = `
  select u.id as user_id, lower(u.email) as email, u.email_verified_at is not null as verified, u.locale,
         coalesce(cp.email_enabled, true) as email_enabled, coalesce(cp.message_enabled, false) as message_enabled, cp.message_address, cp.telegram_chat_id,
         exists (select 1 from memberships m where m.institution_id=$1 and m.user_id=u.id and m.status='active') as active
    from users u left join contact_preferences cp on cp.institution_id=$1 and cp.user_id=u.id
   where u.id = any($2::uuid[]) order by u.id`;

/** The current address for a channel, or why there is none. */
function reach(c: Contact, channel: Channel): { address: string } | { skip: SkipReason } {
  if (!c.active) return { skip: "no_access" };
  if (channel === "email") {
    if (!c.verified) return { skip: "email_unverified" };
    if (!c.email_enabled) return { skip: "email_off" };
    return { address: c.email };
  }
  if (channel === "telegram") return c.telegram_chat_id ? { address: c.telegram_chat_id } : { skip: "telegram_not_connected" };
  if (!c.message_enabled || !c.message_address) return { skip: "message_not_opted_in" };
  return { address: c.message_address };
}

/** How many people each channel would reach. Counts only; never names. */
export async function reachSummary(tx: Queryable, ctx: WorkspaceCtx, userIds: string[], channels: Channel[]): Promise<Record<string, { reachable: number; skipped: number }>> {
  const contacts = await many<Contact>(tx, CONTACT_SQL, [ctx.institution.id, userIds]);
  return Object.fromEntries(
    channels.map((ch) => {
      const addresses = new Set(contacts.map((c) => reach(c, ch)).flatMap((r) => ("address" in r ? [r.address] : [])));
      return [ch, { reachable: addresses.size, skipped: contacts.length - addresses.size }];
    }),
  );
}

// ───────────── Queueing ─────────────

export interface NewBatch {
  userIds: string[];
  channels: readonly Channel[];
  requestKey: string;
  audience?: Audience;
  linkPath?: string | null;
  /** Either wording as typed, or a template rendered in each recipient's language. */
  text?: { subject: string; body: string };
  template?: { key: string; params: Record<string, string> };
}

/**
 * Write a batch and one delivery per person and channel, in the caller's transaction, so nothing is
 * sent unless the caller's own work is saved. The caller checks permission and the module.
 */
export async function queueBatch(tx: Queryable, ctx: WorkspaceCtx, d: NewBatch): Promise<{ id: string; created: boolean }> {
  const inst = ctx.institution.id;
  const made = await one<{ id: string }>(
    tx,
    `insert into message_batches (institution_id, kind, subject, body, template_key, params, link_path, audience, channels, request_key, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (institution_id, request_key) do nothing returning id`,
    [
      inst,
      d.template ? "notice" : "broadcast",
      d.text?.subject ?? null,
      d.text?.body ?? null,
      d.template?.key ?? null,
      JSON.stringify(d.template?.params ?? {}),
      d.linkPath ?? null,
      JSON.stringify(d.audience ?? {}),
      [...d.channels],
      d.requestKey,
      ctx.user.id,
    ],
  );
  if (!made) return { id: (await one<{ id: string }>(tx, "select id from message_batches where request_key=$1", [d.requestKey]))!.id, created: false };
  const contacts = await many<Contact>(tx, CONTACT_SQL, [inst, [...new Set(d.userIds)]]);
  const rows: { user: string; channel: Channel; address: string | null; locale: string; status: string; reason: string | null }[] = [];
  for (const channel of d.channels) {
    const seen = new Set<string>();
    for (const c of contacts) {
      const r = reach(c, channel);
      const address = "address" in r ? r.address : null;
      const reason = "skip" in r ? r.skip : seen.has(r.address) ? "same_address" : null;
      if (address) seen.add(address);
      rows.push({ user: c.user_id, channel, address, locale: isLocale(c.locale) ? c.locale : "en", status: reason ? "skipped" : "queued", reason });
    }
  }
  if (rows.length)
    await tx.query(
      `insert into message_deliveries (institution_id, batch_id, user_id, channel, address, locale, status, reason)
       select $1, $2, x."user", x.channel, x.address, x.locale, x.status, x.reason
         from jsonb_to_recordset($3::jsonb) as x("user" uuid, channel text, address text, locale text, status text, reason text)`,
      [inst, made.id, JSON.stringify(rows)],
    );
  return { id: made.id, created: true };
}

export interface NewNotice {
  userIds: string[];
  /** Message key with ".title" and ".body" below it, in the calling area's own message file. */
  template: string;
  /** Shown in inboxes and, with messaging on, in email: never put private details here. */
  params: Record<string, string>;
  /** Path inside the workspace, e.g. "/events/<id>". */
  linkPath: string;
  /** Unique per thing that happened, e.g. `event-cancelled-<id>`. Repeating it does nothing. */
  dedupeKey: string;
}

/**
 * Tell people that something happened: always in their TamDan inbox, and by email or phone message
 * when the institution uses messaging and the person allows that channel.
 */
export async function notifyUsers(tx: Queryable, ctx: WorkspaceCtx, d: NewNotice): Promise<number> {
  const users = [...new Set(d.userIds)];
  if (!users.length) return 0;
  const lang = isLocale(ctx.institution.language) ? ctx.institution.language : "en";
  const t = createT(messagesFor(lang));
  const a = await one<{ id: string }>(
    tx,
    `insert into announcements (institution_id, title, body, audience, recipient_count, created_by, published_at, publish_key, kind, template_key, params, link_path)
     values ($1,$2,$3,'{}',$4,$5,now(),$6,'notice',$7,$8,$9) on conflict (institution_id, publish_key) do nothing returning id`,
    [ctx.institution.id, t(`${d.template}.title`, d.params), t(`${d.template}.body`, d.params), users.length, ctx.user.id, d.dedupeKey, d.template, JSON.stringify(d.params), d.linkPath],
  );
  if (!a) return 0;
  await tx.query("insert into inbox_items (institution_id, announcement_id, user_id) select $1, $2, unnest($3::uuid[]) on conflict do nothing", [ctx.institution.id, a.id, users]);
  if (moduleWritable(ctx, "messaging"))
    await queueBatch(tx, ctx, { userIds: users, channels: channelsOf(ctx.institution), requestKey: `notice:${d.dedupeKey}`, template: { key: d.template, params: d.params }, linkPath: d.linkPath });
  return users.length;
}

// ───────────── Sending ─────────────

interface Claimed {
  id: string;
  institution_id: string;
  batch_id: string;
  user_id: string;
  channel: Channel;
  address: string;
  locale: string;
  attempts: number;
  provider: string;
}

export interface DeliverResult {
  sent: number;
  retrying: number;
  failed: number;
  uncertain: number;
  skipped: number;
}

/**
 * Send deliveries that are due. Runs with server privileges across institutions, and is safe to run
 * from several processes at once. `now` is for tests.
 */
export async function deliverDue(opts: { limit?: number; now?: Date; provider?: DeliveryProvider; institutionId?: string } = {}): Promise<DeliverResult> {
  // Each row says who sends it: real Telegram, real email, or the simulated provider. A demo institution's
  // messages never leave TamDan, whatever the settings are.
  const usual = opts.provider ?? currentProvider();
  const real = opts.provider ? null : liveTelegramSender();
  const email = opts.provider ? null : liveEmailSender();
  const providerOf = (name: string) => (opts.provider ? usual : name === "telegram" ? real : name === "resend" ? email : usual);
  const risky = opts.provider ? (opts.provider.idempotent ? [] : [opts.provider.name]) : NOT_IDEMPOTENT;
  const now = opts.now ?? (await dbNow());
  const out: DeliverResult = { sent: 0, retrying: 0, failed: 0, uncertain: 0, skipped: 0 };
  const inst = opts.institutionId ?? null;

  // A worker stopped between sending and saving the result. Only an idempotent provider may be asked again.
  if (risky.length)
    out.uncertain += (
      await systemQuery(
        "update message_deliveries set status='uncertain', reason='no_response', lease_until=null, next_attempt_at=null, updated_at=now() where status='sending' and started_at is not null and lease_until < $1 and ($2::uuid is null or institution_id=$2) and ($3::boolean or provider = any($4::text[])) returning id",
        [now, inst, !!opts.provider, risky],
      )
    ).length;

  const claimed = await systemTx((tx) =>
    many<Claimed>(
      tx,
      `update message_deliveries d set status='sending', started_at=null, attempts=d.attempts+1, lease_until=$1::timestamptz + make_interval(secs => ${LEASE_SECONDS}), 
              provider=case when $5::boolean or (select is_demo from institutions where id=d.institution_id) then $3
                            when d.channel='telegram' and $6::boolean then 'telegram' when d.channel='email' and $7::boolean then 'resend' else $3 end, updated_at=now()
        where d.id in (
          select id from message_deliveries
           where ((status='queued' and next_attempt_at <= $1) or (status='sending' and lease_until < $1)) and ($4::uuid is null or institution_id=$4)
           order by next_attempt_at, created_at limit $2 for update skip locked)
        returning d.id, d.institution_id, d.batch_id, d.user_id, d.channel, d.address, d.locale, d.attempts, d.provider`,
      [now, opts.limit ?? 50, usual.name, inst, !!opts.provider, process.env.NODE_ENV === "production" || !!real, emailWanted()],
    ),
  );

  for (const d of claimed) {
    const b = (
      await systemQuery<{ subject: string | null; body: string | null; template_key: string | null; params: Record<string, string>; link_path: string | null; cancelled_at: Date | null; slug: string; name: string; on: boolean }>(
        `select b.subject, b.body, b.template_key, b.params, b.link_path, b.cancelled_at, i.slug, i.name,
                (i.status='active' and coalesce((i.modules->>'messaging')::boolean, false)) as on
           from message_batches b join institutions i on i.id=b.institution_id where b.id=$1`,
        [d.batch_id],
      )
    )[0];
    // Asked again right before sending: someone may have opted out or left since it was queued.
    const [c] = await systemQuery<Contact>(CONTACT_SQL, [d.institution_id, [d.user_id]]);
    const r = b.on ? reach(c, d.channel) : { skip: "module_off" as const };
    if (b.cancelled_at || "skip" in r || r.address !== d.address) {
      const reason = b.cancelled_at ? null : "skip" in r ? r.skip : "address_changed";
      // After an unanswered attempt the message may already be out, so the record says "uncertain".
      const maybeSent = d.attempts > 1 && !!(await systemQuery("select 1 from message_attempts where delivery_id=$1 and outcome='unknown' limit 1", [d.id])).length;
      const status = maybeSent ? "uncertain" : b.cancelled_at ? "cancelled" : reason === "address_changed" ? "failed" : "skipped";
      await systemQuery("update message_deliveries set status=$2, reason=$3, attempts=attempts-1, lease_until=null, next_attempt_at=null, updated_at=now() where id=$1 and status='sending'", [d.id, status, reason]);
      if (status === "failed") out.failed++;
      else if (status === "uncertain") out.uncertain++;
      else out.skipped++;
      continue;
    }

    const locale = isLocale(d.locale) ? d.locale : "en";
    const t = createT(messagesFor(locale));
    const params = { ...b.params, institution: b.name };
    const provider = providerOf(d.provider);
    if (provider && !provider.idempotent) {
      // Say so before sending. No row: this took too long, and another worker has the message now.
      const mine = await systemQuery("update message_deliveries set started_at=now() where id=$1 and status='sending' and attempts=$2 and lease_until > $3 returning id", [d.id, d.attempts, opts.now ?? (await dbNow())]);
      if (!mine.length) continue;
    }
    let res: SendResult;
    if (!provider) res = { outcome: "temporary", reason: "provider_unavailable" };
    else
      try {
        res = await provider.send({
          idempotencyKey: d.id,
          attempt: d.attempts,
          channel: d.channel,
          to: d.address,
          subject: b.template_key ? t(`${b.template_key}.title`, params) : b.subject!,
          body: `${b.template_key ? t(`${b.template_key}.body`, params) : b.body}\n\n${t("mail.footer", params)}`,
          link: appUrl(`/w/${b.slug}${b.link_path ?? "/notifications"}`),
          locale,
        });
      } catch {
        // The provider's own message may hold an address, so only a code is kept.
        res = { outcome: "unknown", reason: "no_response" };
      }
    await settle(d, res, provider?.idempotent ?? true, now, out);
    if (d.channel === "telegram" && res.outcome === "permanent" && res.reason === "telegram_blocked") await forgetChat(d.address);
  }
  return out;
}

const ROUND = 50;
/**
 * Send everything that is due, for at most `ms`. A message to a whole school is more than one round;
 * what is left goes out with the next run.
 */
export async function deliverAll(opts: { institutionId?: string; ms?: number } = {}): Promise<void> {
  const began = Date.now();
  for (;;) {
    const r = await deliverDue({ limit: ROUND, institutionId: opts.institutionId });
    if (r.sent + r.retrying + r.failed + r.uncertain + r.skipped < ROUND || Date.now() - began > (opts.ms ?? 25_000)) return;
  }
}

async function settle(d: Claimed, res: SendResult, idempotent: boolean, now: Date, out: DeliverResult) {
  const canRetry = res.outcome === "temporary" || (res.outcome === "unknown" && idempotent);
  let status: DeliveryStatus;
  let next: Date | null = null;
  if (res.outcome === "accepted") status = "sent";
  else if (canRetry && d.attempts < MAX_ATTEMPTS) {
    status = "queued";
    next = new Date(now.getTime() + BACKOFF_MINUTES[Math.min(d.attempts, BACKOFF_MINUTES.length) - 1] * 60_000);
  } else status = res.outcome === "unknown" ? "uncertain" : "failed";
  await systemTx(async (tx) => {
    await tx.query("insert into message_attempts (institution_id, delivery_id, attempt_no, outcome, reason, provider) values ($1,$2,$3,$4,$5,$6)", [
      d.institution_id,
      d.id,
      d.attempts,
      res.outcome,
      res.outcome === "accepted" ? null : res.reason,
      d.provider,
    ]);
    await tx.query(
      `update message_deliveries set status=$2, reason=$3, provider_ref=coalesce($4, provider_ref), sent_at=case when $2='sent' then now() else sent_at end,
              next_attempt_at=$5, lease_until=null, updated_at=now() where id=$1 and status='sending'`,
      [d.id, status, res.outcome === "accepted" ? null : res.reason, res.outcome === "accepted" ? res.ref : null, next],
    );
  });
  if (status === "sent") out.sent++;
  else if (status === "queued") out.retrying++;
  else if (status === "uncertain") out.uncertain++;
  else out.failed++;
}

/**
 * A person asks to try a failed delivery again, in the caller's transaction. The address is read
 * again (it may have been corrected). Sent, queued and skipped deliveries are never touched.
 * An uncertain delivery needs `acceptDuplicate`, because the first message may have arrived.
 * Returns false when there was nothing to retry.
 */
export async function requeueDelivery(tx: Queryable, ctx: WorkspaceCtx, deliveryId: string, opts: { acceptDuplicate?: boolean } = {}): Promise<boolean> {
  const d = await one<{ id: string; user_id: string; channel: Channel; status: DeliveryStatus; cancelled: boolean }>(
    tx,
    `select d.id, d.user_id, d.channel, d.status, b.cancelled_at is not null as cancelled
       from message_deliveries d join message_batches b on b.id=d.batch_id where d.id=$1 for update of d`,
    [deliveryId],
  );
  if (!d || d.cancelled) return false;
  if (d.status !== "failed" && !(d.status === "uncertain" && opts.acceptDuplicate)) return false;
  const c = await one<Contact>(tx, CONTACT_SQL, [ctx.institution.id, [d.user_id]]);
  const r = c ? reach(c, d.channel) : { skip: "no_access" as const };
  if ("skip" in r) {
    await tx.query("update message_deliveries set status='skipped', reason=$2, next_attempt_at=null, updated_at=now() where id=$1", [d.id, r.skip]);
    return false;
  }
  try {
    await tx.query("update message_deliveries set status='queued', address=$2, reason=null, next_attempt_at=now(), updated_at=now() where id=$1", [d.id, r.address]);
  } catch (e) {
    // Someone else in this batch already has the corrected address.
    if (isUniqueViolation(e, "message_deliveries_address_uq")) throw new AppError("conflict", "messaging.error.sameAddress");
    throw e;
  }
  return true;
}
