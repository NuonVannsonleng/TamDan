// Telegram: sending through a bot, and connecting a person's own chat.
//
// REAL MESSAGES ARE OFF. Without TAMDAN_TELEGRAM_LIVE=1 and the bot's settings nothing leaves TamDan.
// Turning them on needs the product owner's approval. Demo institutions never send real messages.
//
// How a person connects: TamDan makes a link with a one-time token, the person opens it and presses
// Start, and Telegram tells /api/telegram which chat that was. TamDan never asks for a phone number or
// a Telegram name, and doesn't keep the name Telegram sends along.
import { randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { many, one, systemTx, type Queryable } from "../db";
import { conflict } from "../errors";
import { assertModule, ctxTx, type WorkspaceCtx } from "../access/context";
import { hashToken, newToken } from "../auth/password";
import { rateLimit } from "../auth/rate-limit";
import { createT, isLocale, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import type { DeliveryProvider, SendResult } from "./messaging-core";

export const LINK_MINUTES = 15;
const TIMEOUT_MS = 10_000;
/** Telegram's limit for one message. */
const TEXT_MAX = 4096;

interface Bot {
  token: string;
  name: string;
  secret: string;
}

/** The bot's settings, or null when something is missing or wrong. Never log or show them. */
export function botSettings(): Bot | null {
  const { TELEGRAM_BOT_TOKEN: token = "", TELEGRAM_BOT_NAME: name = "", TELEGRAM_WEBHOOK_SECRET: secret = "" } = process.env;
  return /^\d+:[\w-]{20,}$/.test(token) && /^\w{5,32}$/.test(name) && /^[\w-]{24,256}$/.test(secret) ? { token, name, secret } : null;
}
export const telegramWanted = () => process.env.TAMDAN_TELEGRAM_LIVE === "1";
const liveBot = () => (telegramWanted() ? botSettings() : null);

/**
 * How an institution uses Telegram: for real, pretended, or not at all (null). On a production server a
 * real institution never gets the pretended kind: a parent would wait for messages that never come.
 */
export function telegramMode(isDemo: boolean): "telegram" | "simulated" | null {
  if (!isDemo && liveBot()) return "telegram";
  if (isDemo) return "simulated";
  return process.env.NODE_ENV !== "production" ? "simulated" : null;
}

// ───────────── Sending ─────────────

/**
 * Telegram can't recognise a repeated message, so `idempotent` is false: after a lost answer nothing is
 * sent again by itself, and a person decides. The address of a request holds the bot's token, so no
 * error from here may be logged or passed on.
 */
export function telegramSender(token: string, request: typeof fetch = fetch): DeliveryProvider {
  return {
    name: "telegram",
    idempotent: false,
    simulated: false,
    async send(m): Promise<SendResult> {
      const end = m.link ? `\n${m.link}` : "";
      const text = `${m.subject}\n\n${m.body}`.slice(0, TEXT_MAX - end.length) + end;
      let res: Response;
      try {
        res = await request(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Plain text, so nothing a person typed can become a hidden link. No preview of our page.
          body: JSON.stringify({ chat_id: m.to, text, link_preview_options: { is_disabled: true } }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
          redirect: "error",
        });
      } catch {
        return { outcome: "unknown", reason: "no_response" };
      }
      let body: { ok?: unknown; result?: { message_id?: unknown } } | null = null;
      try {
        body = await res.json();
      } catch {
        // Handled by the status below.
      }
      if (res.ok && body?.ok === true) return { outcome: "accepted", ref: `tg-${String(body.result?.message_id ?? "")}` };
      if (res.status === 403) return { outcome: "permanent", reason: "telegram_blocked" };
      if (res.status === 400) return { outcome: "permanent", reason: "address_rejected" };
      // Refused before anything was sent: too fast, or a wrong token that the operator has to mend.
      if (res.status === 429 || res.status === 401 || res.status === 404) return { outcome: "temporary", reason: "provider_unavailable" };
      return { outcome: "unknown", reason: "no_response" };
    },
  };
}

/** Null when real sending was switched off after the message was queued. */
export function liveTelegramSender(): DeliveryProvider | null {
  const bot = liveBot();
  return bot ? telegramSender(bot.token) : null;
}

// ───────────── Connecting ─────────────

async function log(tx: Queryable, institutionId: string, userId: string, action: "opted_in" | "opted_out") {
  await tx.query("insert into contact_consent_events (institution_id, user_id, channel, action) values ($1,$2,'telegram',$3)", [institutionId, userId, action]);
}

async function connect(tx: Queryable, institutionId: string, userId: string, chat: string) {
  await tx.query(
    `insert into contact_preferences (institution_id, user_id, telegram_chat_id, telegram_linked_at) values ($1,$2,$3,now())
     on conflict (institution_id, user_id) do update set telegram_chat_id=$3, telegram_linked_at=now(), updated_at=now()`,
    [institutionId, userId, chat],
  );
  await log(tx, institutionId, userId, "opted_in");
}

/** A link for the signed-in person only. The newest one counts; older ones stop working. */
export async function startTelegramLink(ctx: WorkspaceCtx): Promise<{ url: string; until: number }> {
  assertModule(ctx, "messaging");
  const bot = telegramMode(ctx.institution.is_demo) === "telegram" ? botSettings() : null;
  if (!bot) throw conflict("messaging.telegram.unavailable");
  await rateLimit(`telegram-link:${ctx.user.id}`, 10, 3600);
  const token = newToken();
  const until = new Date(Date.now() + LINK_MINUTES * 60_000);
  await ctxTx(ctx, async (tx) => {
    await tx.query("update telegram_links set used_at=now() where user_id=$1 and used_at is null", [ctx.user.id]);
    await tx.query("insert into telegram_links (institution_id, user_id, token_hash, expires_at) values ($1,$2,$3,$4)", [ctx.institution.id, ctx.user.id, hashToken(token), until]);
  });
  return { url: `https://t.me/${bot.name}?start=${token}`, until: until.getTime() };
}

/** Test mode only: behaves as if the person had pressed Start in Telegram. */
export async function pretendTelegram(ctx: WorkspaceCtx): Promise<void> {
  assertModule(ctx, "messaging");
  if (telegramMode(ctx.institution.is_demo) !== "simulated") throw conflict("messaging.telegram.unavailable");
  // Ends in 9, because some endings make the simulated provider fail on purpose.
  await ctxTx(ctx, (tx) => connect(tx, ctx.institution.id, ctx.user.id, `7${randomInt(1e8, 1e9)}9`));
}

export async function disconnectTelegram(ctx: WorkspaceCtx): Promise<void> {
  assertModule(ctx, "messaging");
  await ctxTx(ctx, async (tx) => {
    const r = await one(tx, "update contact_preferences set telegram_chat_id=null, telegram_linked_at=null, updated_at=now() where user_id=$1 and telegram_chat_id is not null returning user_id", [ctx.user.id]);
    if (r) await log(tx, ctx.institution.id, ctx.user.id, "opted_out");
  });
}

/** Forget a chat in every institution: the person wrote /stop or blocked the bot. */
export async function forgetChat(chat: string): Promise<number> {
  return systemTx(async (tx) => {
    const rows = await many<{ institution_id: string; user_id: string }>(
      tx,
      "update contact_preferences set telegram_chat_id=null, telegram_linked_at=null, updated_at=now() where telegram_chat_id=$1 returning institution_id, user_id",
      [chat],
    );
    for (const r of rows) await log(tx, r.institution_id, r.user_id, "opted_out");
    return rows.length;
  });
}

// ───────────── What Telegram tells us ─────────────

export function isFromTelegram(header: string | null): boolean {
  const bot = liveBot();
  if (!bot || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(bot.secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const chat = z.object({ id: z.number().int().positive(), type: z.literal("private") });
const updateSchema = z.union([
  z.object({ message: z.object({ chat, text: z.string().max(5000).default(""), from: z.object({ language_code: z.string().optional() }).optional() }) }),
  z.object({ my_chat_member: z.object({ chat, new_chat_member: z.object({ status: z.string() }) }) }),
]);

export interface Reply {
  method: "sendMessage";
  chat_id: string;
  text: string;
}

/**
 * Handle one update and return the answer for the chat, if any. Groups and everything else are ignored.
 * Telegram may send the same update twice, so each step can be repeated.
 */
export async function handleTelegram(update: unknown): Promise<Reply | null> {
  const u = updateSchema.safeParse(update);
  if (!u.success) return null;
  if ("my_chat_member" in u.data) {
    const { chat: c, new_chat_member: m } = u.data.my_chat_member;
    if (m.status === "kicked" || m.status === "left") await forgetChat(String(c.id));
    return null;
  }
  const m = u.data.message;
  const id = String(m.chat.id);
  await rateLimit(`telegram-chat:${id}`, 30, 600);
  const theirs: Locale = m.from?.language_code?.toLowerCase().startsWith("km") ? "km" : "en";
  const say = (key: string, locale: Locale = theirs, params: Record<string, string> = {}): Reply => ({ method: "sendMessage", chat_id: id, text: createT(messagesFor(locale))(`messaging.telegram.bot.${key}`, params) });
  const [command, token] = m.text.trim().split(/\s+/);
  if (command === "/stop") return say((await forgetChat(id)) ? "stopped" : "nothing");
  if (command !== "/start" || !token) return say("help");
  if (!/^[\w-]{20,64}$/.test(token)) return say("expired");

  const done = await systemTx(async (tx) => {
    const hash = hashToken(token);
    const l = await one<{ id: string; institution_id: string; user_id: string; open: boolean; name: string; locale: string; chat: string | null; allowed: boolean }>(
      tx,
      `select l.id, l.institution_id, l.user_id, l.used_at is null and l.expires_at > now() as open, i.name, u.locale, cp.telegram_chat_id as chat,
              i.status='active' and not i.is_demo and coalesce((i.modules->>'messaging')::boolean, false)
                and exists (select 1 from memberships m where m.institution_id=l.institution_id and m.user_id=l.user_id and m.status='active') as allowed
         from telegram_links l join institutions i on i.id=l.institution_id join users u on u.id=l.user_id
         left join contact_preferences cp on cp.institution_id=l.institution_id and cp.user_id=l.user_id
        where l.token_hash=$1 for update of l`,
      [hash],
    );
    if (!l?.allowed) return null;
    const ok = { name: l.name, locale: isLocale(l.locale) ? l.locale : theirs };
    if (!l.open) return l.chat === id ? ok : null;
    await tx.query("update telegram_links set used_at=now() where id=$1", [l.id]);
    await connect(tx, l.institution_id, l.user_id, id);
    return ok;
  });
  return done ? say("connected", done.locale, { institution: done.name }) : say("expired");
}

/** Used and old links are of no use to anyone. */
export async function tidyTelegramLinks(): Promise<void> {
  await systemTx((tx) => tx.query("delete from telegram_links where expires_at < now() - interval '1 day'"));
}
