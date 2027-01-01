// Email, opt-in phone messages and Telegram: composing, delivery results, retries, and each member's own
// choices. The delivery engine itself is in messaging-core.ts.
//
// What people who manage messages may see:
//  - broadcasts: each recipient with a masked address, the result and why it failed;
//  - notices from other areas: the wording without its details, and totals. No names, addresses or
//    sender, because "who got a notice" can say who borrowed, asked or was refused something;
//  - notices about help requests: only how many could not be delivered. They are not listed one by
//    one, so nobody can tell from this page that someone wrote to a confidential topic.
//
// Only the signed-in person can change what they receive. No function here takes a user id for that,
// and none may be added.
import { randomInt } from "node:crypto";
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, invalid, notFound, zodFields } from "../errors";
import { assertCan, assertModule, campusScope, ctxTx, type WorkspaceCtx } from "../access/context";
import { hashPassword, hashToken, verifyPassword } from "../auth/password";
import { rateLimit } from "../auth/rate-limit";
import { createT, isLocale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { applyAudienceScope, audienceSchema, audienceUserIds, type Audience } from "./announcements";
import { audit } from "./audit";
import { CHANNELS, channelsOf, currentProvider, queueBatch, requeueDelivery, type Channel, type DeliveryStatus, type SendResult, type SkipReason } from "./messaging-core";

export const MESSAGES_PAGE = 50;
export const SUBJECT_MAX = 160;
export const EMAIL_MAX = 5000;
/** Our own limit, so a phone message stays short. Not a rule of any phone network. */
export const PHONE_MAX = 300;
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;

const uuid = z.string().uuid();
const isUuid = (v: unknown): v is string => uuid.safeParse(v).success;
const flag = z.preprocess((v) => v === true || v === "on" || v === "true" || v === "1", z.boolean());
const pageNo = (p: unknown) => Math.min(10_000, Math.max(1, Math.floor(Number(p)) || 1));

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

/** True while email and phone messages don't leave TamDan. Every messaging screen says so. */
export const deliverySimulated = () => currentProvider().simulated;

// ───────────── Composing ─────────────

const recipients = z.object({
  channels: z
    .array(z.enum(CHANNELS))
    .min(1, "messaging.error.chooseChannel")
    .transform((v) => CHANNELS.filter((c) => v.includes(c))),
  audience: audienceSchema,
});
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "v.required")
    .max(max, "messaging.error.tooLong")
    .transform((v) => v.normalize("NFC"));
const sendSchema = recipients
  .extend({ subject: text(SUBJECT_MAX), body: text(EMAIL_MAX), requestKey: z.string().min(8).max(100) })
  .refine((d) => !d.channels.includes("message") || d.body.length <= PHONE_MAX, { path: ["body"], message: "messaging.error.tooLongPhone" });

/** Telegram isn't offered where this server can't use it. */
function assertChannels(ctx: WorkspaceCtx, channels: readonly Channel[]) {
  const can = channelsOf(ctx.institution);
  if (channels.some((c) => !can.includes(c))) throw invalid({ channels: "messaging.telegram.unavailable" });
}

function assertSender(ctx: WorkspaceCtx) {
  assertModule(ctx, "messaging");
  assertCan(ctx, "messaging.manage");
}

const sorted = (v: string[] | undefined) => [...new Set(v ?? [])].sort();
const sameList = (a: string[] | undefined, b: string[] | undefined) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

export interface ChannelPreview {
  channel: Channel;
  reachable: number;
  skipped: number;
  /** Why people won't be reached. Counts only; never names. */
  reasons: { reason: SkipReason; count: number }[];
}
export interface SendPreview {
  /** Accounts in the audience. People without an account can't receive anything. */
  people: number;
  channels: ChannelPreview[];
}

/** The same rules as queueBatch() in messaging-core, counted per reason. A test keeps the two equal. */
async function previewReach(tx: Queryable, ctx: WorkspaceCtx, userIds: string[], channels: readonly Channel[]): Promise<ChannelPreview[]> {
  const people = await many<{ email: string; verified: boolean; email_on: boolean; message_on: boolean; message_address: string | null; telegram_chat_id: string | null }>(
    tx,
    `select lower(u.email) as email, u.email_verified_at is not null as verified, coalesce(cp.email_enabled, true) as email_on,
            coalesce(cp.message_enabled, false) as message_on, cp.message_address, cp.telegram_chat_id
       from users u left join contact_preferences cp on cp.institution_id=$1 and cp.user_id=u.id where u.id = any($2::uuid[]) order by u.id`,
    [ctx.institution.id, userIds],
  );
  return channels.map((channel) => {
    const seen = new Set<string>();
    const reasons = new Map<SkipReason, number>();
    for (const p of people) {
      const address = channel === "email" ? p.email : channel === "telegram" ? p.telegram_chat_id : p.message_address;
      const reason: SkipReason | null =
        channel === "email" ? (!p.verified ? "email_unverified" : !p.email_on ? "email_off" : null) : channel === "telegram" ? (p.telegram_chat_id ? null : "telegram_not_connected") : !p.message_on || !p.message_address ? "message_not_opted_in" : null;
      const skip = reason ?? (seen.has(address!) ? "same_address" : null);
      if (skip) reasons.set(skip, (reasons.get(skip) ?? 0) + 1);
      else seen.add(address!);
    }
    return { channel, reachable: seen.size, skipped: people.length - seen.size, reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count) };
  });
}

/** How many people a message would reach on each channel, and why the others wouldn't get it. */
export async function previewSend(ctx: WorkspaceCtx, input: unknown): Promise<SendPreview> {
  assertSender(ctx);
  const d = parse(recipients, input);
  assertChannels(ctx, d.channels);
  return ctxTx(ctx, async (tx) => {
    const ids = await audienceUserIds(tx, await applyAudienceScope(tx, ctx, d.audience, "messaging.manage"), ctx.today);
    return { people: ids.length, channels: await previewReach(tx, ctx, ids, d.channels) };
  });
}

/**
 * Save a message for sending, once per request key. A repeat with the same content returns the first
 * batch; the same key with other content is a conflict. Call deliverSoon() afterwards.
 */
export async function sendBroadcast(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; created: boolean }> {
  assertSender(ctx);
  const d = parse(sendSchema, input);
  assertChannels(ctx, d.channels);
  // Notices use "notice:…", so a typed key can never collide with one.
  const key = `send:${d.requestKey}`;
  return ctxTx(ctx, async (tx) => {
    const a = await applyAudienceScope(tx, ctx, d.audience, "messaging.manage");
    const audience = { campusIds: sorted(a.campusIds), sectionIds: sorted(a.sectionIds), roles: sorted(a.roles) } as Audience;
    const first = async () => {
      const b = await one<{ id: string; subject: string; body: string; channels: string[]; audience: Audience; created_by: string }>(
        tx,
        "select id, subject, body, channels, audience, created_by from message_batches where request_key=$1",
        [key],
      );
      if (!b) return null;
      const same =
        b.created_by === ctx.user.id &&
        b.subject === d.subject &&
        b.body === d.body &&
        sameList(b.channels, d.channels) &&
        sameList(b.audience.campusIds, audience.campusIds) &&
        sameList(b.audience.sectionIds, audience.sectionIds) &&
        sameList(b.audience.roles, audience.roles);
      if (!same) throw conflict("messaging.error.keyReused");
      return { id: b.id, created: false };
    };
    const prior = await first();
    if (prior) return prior;
    const ids = await audienceUserIds(tx, audience, ctx.today);
    if (!(await previewReach(tx, ctx, ids, d.channels)).some((c) => c.reachable > 0)) throw conflict("messaging.error.nobody");
    const b = await queueBatch(tx, ctx, { userIds: ids, channels: d.channels, requestKey: key, audience, text: { subject: d.subject, body: d.body } });
    // Another request with this key was saved a moment ago.
    if (!b.created) return (await first())!;
    await audit(tx, ctx.institution.id, "message.sent", "message_batch", b.id, { channels: d.channels, recipients: ids.length });
    return b;
  });
}

// ───────────── Batches ─────────────

export interface BatchCounts {
  waiting: number;
  sent: number;
  failed: number;
  uncertain: number;
  skipped: number;
  cancelled: number;
}
export interface BatchRow extends BatchCounts {
  id: string;
  kind: "broadcast" | "notice";
  /** Broadcasts only. */
  subject: string | null;
  /** Notices only: the message key. Its parameters are never returned. */
  template_key: string | null;
  channels: Channel[];
  created_at: Date;
  cancelled_at: Date | null;
  /** Broadcasts only: who sent it. */
  author: string | null;
}

const COUNTS = `count(*) filter (where d.status in ('queued','sending'))::int as waiting, count(*) filter (where d.status='sent')::int as sent,
  count(*) filter (where d.status='failed')::int as failed, count(*) filter (where d.status='uncertain')::int as uncertain,
  count(*) filter (where d.status='skipped')::int as skipped, count(*) filter (where d.status='cancelled')::int as cancelled`;
const BATCH = `b.id, b.kind, b.subject, b.template_key, b.channels, b.created_at, b.cancelled_at,
  case when b.kind='broadcast' then (select display_name from users where id=b.created_by) end as author, n.*`;
const NOT_HELP = "coalesce(b.template_key, '') not like 'help.%'";
/** $1: whole institution, $2: the caller. A campus-limited manager sees only what they sent. */
const VISIBLE = `($1::boolean or b.created_by=$2) and ${NOT_HELP}`;
const visibility = (ctx: WorkspaceCtx) => [campusScope(ctx, "messaging.manage") === null, ctx.user.id];

export interface BatchList {
  rows: BatchRow[];
  total: number;
  page: number;
  pageSize: number;
  /** Notices about help requests that need attention. null when there are none or for a campus-limited manager. */
  helpNotices: { failed: number; uncertain: number } | null;
}

/** Sent messages, those with failures first. */
export async function listBatches(ctx: WorkspaceCtx, f: { kind?: string; page?: number } = {}): Promise<BatchList> {
  assertSender(ctx);
  const page = pageNo(f.page);
  const kind = f.kind === "broadcast" || f.kind === "notice" ? f.kind : null;
  const params = [...visibility(ctx), kind];
  const where = `where ${VISIBLE} and ($3::text is null or b.kind=$3)`;
  return ctxTx(ctx, async (tx) => {
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n from message_batches b ${where}`, params))!.n;
    const rows = await many<BatchRow>(
      tx,
      `select ${BATCH} from message_batches b cross join lateral (select ${COUNTS} from message_deliveries d where d.batch_id=b.id) n ${where}
        order by (b.cancelled_at is null and n.failed + n.uncertain > 0) desc, b.created_at desc limit ${MESSAGES_PAGE} offset $4`,
      [...params, (page - 1) * MESSAGES_PAGE],
    );
    let helpNotices: BatchList["helpNotices"] = null;
    if (params[0]) {
      const h = (await one<BatchCounts>(tx, `select ${COUNTS} from message_deliveries d join message_batches b on b.id=d.batch_id where not (${NOT_HELP})`))!;
      if (h.failed || h.uncertain) helpNotices = { failed: h.failed, uncertain: h.uncertain };
    }
    return { rows, total, page, pageSize: MESSAGES_PAGE, helpNotices };
  });
}

async function loadBatch(tx: Queryable, ctx: WorkspaceCtx, batchId: string, lock?: "update" | "share"): Promise<{ id: string; kind: BatchRow["kind"]; cancelled_at: Date | null }> {
  const b = isUuid(batchId)
    ? await one<{ id: string; kind: BatchRow["kind"]; cancelled_at: Date | null }>(tx, `select b.id, b.kind, b.cancelled_at from message_batches b where b.id=$3 and ${VISIBLE}${lock ? ` for ${lock}` : ""}`, [
        ...visibility(ctx),
        batchId,
      ])
    : null;
  if (!b) throw notFound();
  return b;
}

export interface BatchView extends BatchRow {
  body: string | null;
  /** Group names, never recipients. null for notices. */
  audience: { campuses: string[]; sections: string[]; roles: string[] } | null;
  /** Reasons of failed, uncertain and skipped deliveries, per channel. */
  reasons: { channel: Channel; status: DeliveryStatus; reason: string; count: number }[];
}

export async function getBatch(ctx: WorkspaceCtx, batchId: string): Promise<BatchView> {
  assertSender(ctx);
  return ctxTx(ctx, async (tx) => {
    const { id } = await loadBatch(tx, ctx, batchId);
    const { audience_raw, ...b } = (await one<BatchRow & { body: string | null; audience_raw: Audience }>(
      tx,
      `select ${BATCH}, b.body, b.audience as audience_raw from message_batches b cross join lateral (select ${COUNTS} from message_deliveries d where d.batch_id=b.id) n where b.id=$1`,
      [id],
    ))!;
    const reasons = await many<BatchView["reasons"][number]>(
      tx,
      `select channel, status, reason, count(*)::int as count from message_deliveries where batch_id=$1 and reason is not null and status in ('failed','uncertain','skipped')
        group by channel, status, reason order by channel, status, count desc`,
      [id],
    );
    const names = async (table: "campuses" | "sections", ids: string[] | undefined) =>
      ids?.length ? (await many<{ name: string }>(tx, `select name from ${table} where id = any($1::uuid[]) order by name`, [ids])).map((r) => r.name) : [];
    return {
      ...b,
      reasons,
      audience: b.kind === "broadcast" ? { campuses: await names("campuses", audience_raw.campusIds), sections: await names("sections", audience_raw.sectionIds), roles: audience_raw.roles ?? [] } : null,
    };
  });
}

export const DELIVERY_FILTERS = ["failed", "uncertain", "waiting", "sent", "skipped", "cancelled"] as const;
export interface DeliveryRow {
  id: string;
  name: string;
  channel: Channel;
  /** Masked; the full address never leaves the server. */
  address: string | null;
  status: DeliveryStatus;
  reason: string | null;
  attempts: number;
  next_attempt_at: Date | null;
  sent_at: Date | null;
  history: { outcome: "accepted" | "temporary" | "permanent" | "unknown"; reason: string | null; at: string }[];
}

/** A Telegram chat shows its last digits. "sokha@school.test" → "s•••@school.test"; "+85512345678" → "+855•••78". */
export function maskAddress(channel: Channel, address: string | null): string | null {
  if (!address) return null;
  if (channel === "telegram") return `•••${address.slice(-3)}`;
  if (channel === "message") return `${address.slice(0, 4)}•••${address.slice(-2)}`;
  const at = address.lastIndexOf("@");
  return `${at > 1 ? address[0] : ""}•••${address.slice(at)}`;
}

/** Deliveries of a broadcast, those needing attention first. Notices have totals only. */
export async function listDeliveries(ctx: WorkspaceCtx, batchId: string, f: { status?: string; page?: number } = {}): Promise<{ rows: DeliveryRow[]; total: number; page: number; pageSize: number }> {
  assertSender(ctx);
  const page = pageNo(f.page);
  const status = DELIVERY_FILTERS.includes(f.status as (typeof DELIVERY_FILTERS)[number]) ? f.status : null;
  return ctxTx(ctx, async (tx) => {
    const b = await loadBatch(tx, ctx, batchId);
    if (b.kind !== "broadcast") throw notFound();
    const where = "where d.batch_id=$1 and ($2::text is null or d.status = any(case when $2='waiting' then array['queued','sending'] else array[$2] end))";
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n from message_deliveries d ${where}`, [b.id, status]))!.n;
    const rows = await many<DeliveryRow>(
      tx,
      `select d.id, u.display_name as name, d.channel, d.address, d.status, d.reason, d.attempts, case when d.status='queued' then d.next_attempt_at end as next_attempt_at, d.sent_at,
              coalesce((select json_agg(json_build_object('outcome', a.outcome, 'reason', a.reason, 'at', a.created_at) order by a.created_at) from message_attempts a where a.delivery_id=d.id), '[]') as history
         from message_deliveries d join users u on u.id=d.user_id ${where}
        order by array_position(array['failed','uncertain','sending','queued','sent','skipped','cancelled'], d.status), lower(u.display_name), d.channel, d.id limit ${MESSAGES_PAGE} offset $3`,
      [b.id, status, (page - 1) * MESSAGES_PAGE],
    );
    return { rows: rows.map((r) => ({ ...r, address: maskAddress(r.channel, r.address) })), total, page, pageSize: MESSAGES_PAGE };
  });
}

// ───────────── Trying again and cancelling ─────────────

export interface RetryResult {
  /** Waiting to be sent again. */
  queued: number;
  /** Not tried again: the person can't be reached now, or someone else already has that address. */
  kept: number;
}

async function requeueAll(tx: Queryable, ctx: WorkspaceCtx, ids: string[], acceptDuplicate: boolean): Promise<RetryResult> {
  const out: RetryResult = { queued: 0, kept: 0 };
  for (const id of ids) {
    await tx.query("savepoint retry_one");
    try {
      if (await requeueDelivery(tx, ctx, id, { acceptDuplicate })) out.queued++;
      else out.kept++;
      await tx.query("release savepoint retry_one");
    } catch (e) {
      // One shared address must not stop the others.
      if ((e as { messageKey?: string }).messageKey !== "messaging.error.sameAddress") throw e;
      await tx.query("rollback to savepoint retry_one");
      out.kept++;
    }
  }
  return out;
}

const which = z.enum(["failed", "uncertain"]);
const accepted = (status: string, acceptDuplicate: boolean) => {
  if (status === "uncertain" && !acceptDuplicate) throw conflict("messaging.error.confirmDuplicate");
};

/** Try one delivery of a broadcast again. Pressing twice changes nothing the second time. */
export async function retryDelivery(ctx: WorkspaceCtx, input: unknown): Promise<RetryResult> {
  assertSender(ctx);
  const d = parse(z.object({ deliveryId: uuid, acceptDuplicate: flag }), input);
  return ctxTx(ctx, async (tx) => {
    const row = await one<{ batch_id: string; status: string }>(tx, "select batch_id, status from message_deliveries where id=$1", [d.deliveryId]);
    if (!row) throw notFound();
    const b = await loadBatch(tx, ctx, row.batch_id, "share");
    if (b.kind !== "broadcast") throw notFound();
    if (b.cancelled_at) throw conflict("messaging.error.cancelled");
    if (row.status !== "failed" && row.status !== "uncertain") return { queued: 0, kept: 0 };
    accepted(row.status, d.acceptDuplicate);
    const r = await requeueAll(tx, ctx, [d.deliveryId], d.acceptDuplicate);
    await audit(tx, ctx.institution.id, "message.retried", "message_batch", b.id, { deliveryId: d.deliveryId, from: row.status, queued: r.queued });
    return r;
  });
}

/** Try every failed (or every uncertain) delivery of one batch again. */
export async function retryBatch(ctx: WorkspaceCtx, input: unknown): Promise<RetryResult> {
  assertSender(ctx);
  const d = parse(z.object({ batchId: uuid, which, acceptDuplicate: flag }), input);
  accepted(d.which, d.acceptDuplicate);
  return ctxTx(ctx, async (tx) => {
    const b = await loadBatch(tx, ctx, d.batchId, "share");
    if (b.cancelled_at) throw conflict("messaging.error.cancelled");
    const ids = await many<{ id: string }>(tx, "select id from message_deliveries where batch_id=$1 and status=$2 order by id", [b.id, d.which]);
    const r = await requeueAll(tx, ctx, ids.map((x) => x.id), d.which === "uncertain");
    if (ids.length) await audit(tx, ctx.institution.id, "message.retried", "message_batch", b.id, { from: d.which, queued: r.queued });
    return r;
  });
}

/** Notices about help requests are retried together, without showing which or for whom. */
export async function retryHelpNotices(ctx: WorkspaceCtx, input: unknown): Promise<RetryResult> {
  assertSender(ctx);
  if (campusScope(ctx, "messaging.manage") !== null) throw notFound();
  const d = parse(z.object({ which, acceptDuplicate: flag }), input);
  accepted(d.which, d.acceptDuplicate);
  return ctxTx(ctx, async (tx) => {
    const ids = await many<{ id: string }>(tx, `select d.id from message_deliveries d join message_batches b on b.id=d.batch_id where not (${NOT_HELP}) and d.status=$1 order by d.id`, [d.which]);
    return requeueAll(tx, ctx, ids.map((x) => x.id), d.which === "uncertain");
  });
}

export interface CancelResult {
  cancelled: number;
  /** Already sent, or being sent at this moment. They can't be recalled. */
  sent: number;
  /** May have been sent before the answer was lost. */
  uncertain: number;
}

/** Stop what is still waiting. Only broadcasts: a notice belongs to the work that caused it. */
export async function cancelBatch(ctx: WorkspaceCtx, batchId: string): Promise<CancelResult> {
  assertSender(ctx);
  return ctxTx(ctx, async (tx) => {
    const b = await loadBatch(tx, ctx, batchId, "update");
    if (b.kind !== "broadcast") throw conflict("messaging.error.noticeCancel");
    if (!b.cancelled_at) {
      await tx.query("update message_batches set cancelled_at=now(), cancelled_by=$2 where id=$1", [b.id, ctx.user.id]);
      const stopped = await many(
        tx,
        `update message_deliveries d set status=case when u.lost then 'uncertain' else 'cancelled' end, reason=case when u.lost then 'no_response' end, next_attempt_at=null, updated_at=now()
           from (select x.id, exists (select 1 from message_attempts a where a.delivery_id=x.id and a.outcome='unknown') as lost from message_deliveries x where x.batch_id=$1) u
          where d.id=u.id and d.status='queued' returning d.id`,
        [b.id],
      );
      await audit(tx, ctx.institution.id, "message.cancelled", "message_batch", b.id, { stopped: stopped.length });
    }
    const c = (await one<BatchCounts>(tx, `select ${COUNTS} from message_deliveries d where d.batch_id=$1`, [b.id]))!;
    return { cancelled: c.cancelled, sent: c.sent + c.waiting, uncertain: c.uncertain };
  });
}

// ───────────── My notifications ─────────────

export interface MyPreferences {
  email: string;
  emailVerified: boolean;
  emailEnabled: boolean;
  messageEnabled: boolean;
  /** The person's own number, shown only to them. */
  phone: string | null;
  phoneConfirmed: boolean;
  /** Since when messages also go to the person's Telegram. */
  telegramSince: Date | null;
  /** A code was sent to `phone` and can still be entered. */
  codeWaiting: boolean;
  history: { id: string; channel: Channel; action: "opted_in" | "opted_out"; created_at: Date }[];
}

export async function getMyPreferences(ctx: WorkspaceCtx): Promise<MyPreferences> {
  assertModule(ctx, "messaging");
  return ctxTx(ctx, async (tx) => {
    const p = await one<Prefs & { telegram_linked_at: Date | null }>(tx, "select email_enabled, message_enabled, message_address, message_verified_at, telegram_linked_at from contact_preferences where user_id=$1", [ctx.user.id]);
    const code = await one<{ address: string; open: boolean }>(
      tx,
      `select address, (used_at is null and expires_at > now() and failed_attempts < ${CODE_TRIES}) as open from contact_verifications where user_id=$1 order by created_at desc limit 1`,
      [ctx.user.id],
    );
    return {
      email: ctx.user.email,
      emailVerified: ctx.user.verified,
      emailEnabled: p?.email_enabled ?? true,
      messageEnabled: p?.message_enabled ?? false,
      phone: p?.message_address ?? null,
      phoneConfirmed: !!p?.message_verified_at,
      telegramSince: p?.telegram_linked_at ?? null,
      codeWaiting: !!code?.open && code.address === p?.message_address,
      history: await many(tx, "select id, channel, action, created_at from contact_consent_events where user_id=$1 order by created_at desc, id limit 50", [ctx.user.id]),
    };
  });
}

interface Prefs {
  email_enabled: boolean;
  message_enabled: boolean;
  message_address: string | null;
  message_verified_at: Date | null;
}

/** The caller's own row, locked. */
async function lockMine(tx: Queryable, ctx: WorkspaceCtx): Promise<Prefs> {
  await tx.query("insert into contact_preferences (institution_id, user_id) values ($1,$2) on conflict do nothing", [ctx.institution.id, ctx.user.id]);
  return (await one<Prefs>(tx, "select email_enabled, message_enabled, message_address, message_verified_at from contact_preferences where user_id=$1 for update", [ctx.user.id]))!;
}

async function consent(tx: Queryable, ctx: WorkspaceCtx, channel: Channel, on: boolean) {
  await tx.query("insert into contact_consent_events (institution_id, user_id, channel, action) values ($1,$2,$3,$4)", [ctx.institution.id, ctx.user.id, channel, on ? "opted_in" : "opted_out"]);
}

/** Turn email from this institution on or off. Off applies to anything not sent yet. */
export async function setMyEmail(ctx: WorkspaceCtx, on: boolean): Promise<void> {
  assertModule(ctx, "messaging");
  await ctxTx(ctx, async (tx) => {
    const p = await lockMine(tx, ctx);
    if (p.email_enabled === on) return;
    await tx.query("update contact_preferences set email_enabled=$2, updated_at=now() where user_id=$1", [ctx.user.id, on]);
    await consent(tx, ctx, "email", on);
  });
}

/** Turn phone messages off, or on again for a number the person has already confirmed. */
export async function setMyMessages(ctx: WorkspaceCtx, on: boolean): Promise<void> {
  assertModule(ctx, "messaging");
  await ctxTx(ctx, async (tx) => {
    const p = await lockMine(tx, ctx);
    if (on && !p.message_verified_at) throw conflict("messaging.error.confirmFirst");
    if (p.message_enabled === on) return;
    await tx.query("update contact_preferences set message_enabled=$2, updated_at=now() where user_id=$1", [ctx.user.id, on]);
    await consent(tx, ctx, "message", on);
  });
}

/** Turn phone messages off and remove the number. */
export async function forgetMyPhone(ctx: WorkspaceCtx): Promise<void> {
  assertModule(ctx, "messaging");
  await ctxTx(ctx, async (tx) => {
    const p = await lockMine(tx, ctx);
    await tx.query("update contact_preferences set message_enabled=false, message_address=null, message_verified_at=null, updated_at=now() where user_id=$1", [ctx.user.id]);
    if (p.message_enabled) await consent(tx, ctx, "message", false);
  });
}

const phoneSchema = z.object({
  phone: z
    .string()
    .transform((v) => v.replace(/[\s().-]/g, ""))
    .pipe(z.string().regex(/^\+[1-9][0-9]{7,14}$/, "messaging.error.phone")),
});

/**
 * Send a six-digit code to the caller's own number. A different number turns messages off until it
 * is confirmed. The code goes to the phone only: it is never returned, logged or stored readable.
 */
export async function requestPhoneCode(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "messaging");
  const { phone } = parse(phoneSchema, input);
  await rateLimit(`contact-code-user:${ctx.user.id}`, 5, 3600);
  await rateLimit(`contact-code-number:${hashToken(phone)}`, 5, 3600);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const codeHash = await hashPassword(code);
  const { id, locale } = await ctxTx(ctx, async (tx) => {
    const p = await lockMine(tx, ctx);
    if (p.message_address !== phone) {
      await tx.query("update contact_preferences set message_enabled=false, message_address=$2, message_verified_at=null, updated_at=now() where user_id=$1", [ctx.user.id, phone]);
      if (p.message_enabled) await consent(tx, ctx, "message", false);
    }
    return (await one<{ id: string; locale: string }>(
      tx,
      `insert into contact_verifications (institution_id, user_id, address, code_hash, expires_at) values ($1,$2,$3,$4, now() + make_interval(mins => ${CODE_MINUTES}))
       returning id, (select locale from users where id=$2) as locale`,
      [ctx.institution.id, ctx.user.id, phone, codeHash],
    ))!;
  });
  const t = createT(messagesFor(isLocale(locale) ? locale : "en"));
  const vars = { code, institution: ctx.institution.name, minutes: CODE_MINUTES };
  let res: SendResult = { outcome: "temporary", reason: "provider_unavailable" };
  for (let attempt = 1; attempt <= 3 && res.outcome === "temporary"; attempt++) {
    try {
      res = await currentProvider().send({ idempotencyKey: `verify-${id}`, attempt, channel: "message", to: phone, subject: t("messaging.verify.subject", vars), body: t("messaging.verify.body", vars), link: null });
    } catch {
      res = { outcome: "unknown", reason: "no_response" };
    }
  }
  // After a lost answer the code may still arrive, so it stays usable.
  if (res.outcome === "accepted" || res.outcome === "unknown") return;
  await ctxTx(ctx, (tx) => tx.query("update contact_verifications set used_at=now() where id=$1", [id]));
  throw conflict("messaging.error.codeNotSent");
}

/** Enter the code: confirms the number and turns phone messages on. Only the newest code counts. */
export async function confirmPhoneCode(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "messaging");
  const { code } = parse(
    z.object({
      code: z
        .string()
        .transform((v) => v.replace(/\s/g, ""))
        .pipe(z.string().regex(/^[0-9]{6}$/, "messaging.error.codeFormat")),
    }),
    input,
  );
  // A wrong try must be saved, so the transaction returns the problem instead of throwing it.
  const problem = await ctxTx(ctx, async (tx): Promise<string | null> => {
    const p = await lockMine(tx, ctx);
    const v = await one<{ id: string; address: string; code_hash: string; failed_attempts: number; used: boolean; expired: boolean }>(
      tx,
      "select id, address, code_hash, failed_attempts, used_at is not null as used, expires_at <= now() as expired from contact_verifications where user_id=$1 order by created_at desc limit 1 for update",
      [ctx.user.id],
    );
    if (!v || v.used || v.address !== p.message_address) return "messaging.error.noCode";
    if (v.failed_attempts >= CODE_TRIES) return "messaging.error.codeTooMany";
    if (v.expired) return "messaging.error.codeExpired";
    if (!(await verifyPassword(code, v.code_hash))) {
      await tx.query("update contact_verifications set failed_attempts=failed_attempts+1 where id=$1", [v.id]);
      return v.failed_attempts + 1 >= CODE_TRIES ? "messaging.error.codeTooMany" : "messaging.error.codeWrong";
    }
    await tx.query("update contact_verifications set used_at=now() where id=$1", [v.id]);
    await tx.query("update contact_preferences set message_enabled=true, message_verified_at=now(), updated_at=now() where user_id=$1", [ctx.user.id]);
    if (!p.message_enabled) await consent(tx, ctx, "message", true);
    return null;
  });
  if (problem) throw invalid({ code: problem }, problem);
}
