// What the owner sees and does under Integrations: API keys, webhook endpoints and deliveries.
// Workspace code can write a key hash or signing secret but never read one back (migration 0008).
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, ctxTx, type WorkspaceCtx } from "../access/context";
import { hashToken, newToken } from "../auth/password";
import { addDays, isIsoDate } from "@/lib/dates";
import { API_SCOPES, WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT, webhookPayload, type ApiScope, type EventData } from "@/lib/integrations";
import { planIncludes } from "@/lib/templates";
import { audit } from "./audit";
import { API_KEY_PREFIX } from "./public-api";
import { checkWebhookUrl, webhooksLive } from "./webhook-sender";
import type { WebhookDeliveryStatus } from "./webhooks-core";

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}
function manage(ctx: WorkspaceCtx) {
  assertModule(ctx, "integrations");
  assertCan(ctx, "integrations.manage");
}
const uuid = z.uuid();
const name = z
  .string()
  .trim()
  .min(1, "v.required")
  .max(80)
  .transform((s) => s.normalize("NFC"));
/** Nothing leaves TamDan while this is true, and every screen says so. */
export const webhooksSimulated = () => !webhooksLive();

// ───────────── API keys ─────────────

/** The same day next year; the day after 28 February for a leap day. */
export const maxExpiry = (today: string) => {
  const d = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  return isIsoDate(d) && addDays(d, 0) === d ? d : addDays(`${d.slice(0, 8)}28`, 1);
};

export interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  scopes: ApiScope[];
  expires_on: string;
  created_at: Date;
  created_by_name: string;
  last_used_at: Date | null;
  revoked_at: Date | null;
  state: "active" | "expired" | "revoked";
  /** Last 30 days, newest first. */
  usage: { day: string; resource: ApiScope; requests: number; records: number }[];
}

export async function listApiKeys(ctx: WorkspaceCtx): Promise<ApiKeyRow[]> {
  manage(ctx);
  return ctxTx(ctx, async (tx) => {
    const keys = await many<Omit<ApiKeyRow, "usage">>(
      tx,
      `select k.id, k.name, k.key_prefix, k.scopes, k.expires_on, k.created_at, u.display_name as created_by_name, k.last_used_at, k.revoked_at,
              case when k.revoked_at is not null then 'revoked' when k.expires_on < $1::date then 'expired' else 'active' end as state
         from api_keys k join users u on u.id=k.created_by order by (k.revoked_at is null and k.expires_on >= $1::date) desc, k.created_at desc limit 200`,
      [ctx.today],
    );
    const usage = await many<ApiKeyRow["usage"][number] & { key_id: string }>(
      tx,
      "select key_id, day, resource, requests, records from api_key_usage where day > $1::date - 30 order by day desc, resource",
      [ctx.today],
    );
    return keys.map((k) => ({ ...k, usage: usage.filter((x) => x.key_id === k.id).map(({ key_id, ...x }) => (void key_id, x)) }));
  });
}

/** The key is returned here and nowhere else. The request key becomes its id, so a repeat makes no second key. */
export async function createApiKey(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; key: string }> {
  manage(ctx);
  const d = parse(
    z.object({
      requestKey: uuid,
      name,
      scopes: z.array(z.enum(API_SCOPES)).min(1, "integrations.error.chooseScope"),
      expiresOn: z
        .string()
        .min(1, "v.required")
        .refine((v) => isIsoDate(v) && addDays(v, 0) === v, "v.date")
        .refine((v) => v >= ctx.today, "integrations.error.expiryPast")
        .refine((v) => v <= maxExpiry(ctx.today), "integrations.error.expiryMax"),
    }),
    input,
  );
  const key = API_KEY_PREFIX + newToken();
  const scopes = API_SCOPES.filter((s) => d.scopes.includes(s));
  try {
    await ctxTx(ctx, async (tx) => {
      await tx.query("insert into api_keys (id, institution_id, name, key_prefix, key_hash, scopes, expires_on, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)", [
        d.requestKey,
        ctx.institution.id,
        d.name,
        key.slice(0, API_KEY_PREFIX.length + 6),
        hashToken(key),
        scopes,
        d.expiresOn,
        ctx.user.id,
      ]);
      await audit(tx, ctx.institution.id, "api_key.created", "api_key", d.requestKey, { scopes, expiresOn: d.expiresOn });
    });
  } catch (e) {
    if (isUniqueViolation(e, "api_keys_pkey")) throw conflict("integrations.error.alreadyCreated");
    throw e;
  }
  return { id: d.requestKey, key };
}

/** Works at once and always, also in a read-only workspace. Revoking twice changes nothing. */
export async function revokeApiKey(ctx: WorkspaceCtx, keyId: string): Promise<void> {
  assertCan(ctx, "integrations.manage");
  const id = parse(uuid, keyId);
  await ctxTx(ctx, async (tx) => {
    if (!(await one(tx, "select 1 from api_keys where id=$1", [id]))) throw notFound();
    const done = await one(tx, "update api_keys set revoked_at=now(), revoked_by=$2 where id=$1 and revoked_at is null returning id", [id, ctx.user.id]);
    if (done) await audit(tx, ctx.institution.id, "api_key.revoked", "api_key", id, {});
  });
}

// ───────────── Webhook endpoints ─────────────

export interface EndpointRow {
  id: string;
  name: string;
  url: string;
  event_types: string[];
  status: "active" | "paused" | "removed";
  pause_reason: string | null;
  created_at: Date;
  waiting: number;
  delivered: number;
  failed: number;
}
const ENDPOINT_SQL = `
  select w.id, w.name, w.url, w.event_types, w.status, w.pause_reason, w.created_at,
         count(d.id) filter (where d.status in ('queued','sending'))::int as waiting,
         count(d.id) filter (where d.status='delivered')::int as delivered,
         count(d.id) filter (where d.status='failed')::int as failed
    from webhook_endpoints w left join webhook_deliveries d on d.endpoint_id=w.id`;

export async function listEndpoints(ctx: WorkspaceCtx): Promise<EndpointRow[]> {
  manage(ctx);
  return ctxTx(ctx, (tx) => many<EndpointRow>(tx, `${ENDPOINT_SQL} group by w.id order by w.status='removed', w.created_at desc limit 200`));
}

const eventTypes = z
  .array(z.string())
  .min(1, "integrations.error.chooseEvent")
  .refine((a) => a.every((x) => WEBHOOK_EVENT_TYPES.includes(x)), "v.invalid")
  .transform((a) => WEBHOOK_EVENT_TYPES.filter((x) => a.includes(x)));

/** The signing secret is returned here and nowhere else; a lost one means a new endpoint. */
export async function createEndpoint(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; secret: string }> {
  manage(ctx);
  const d = parse(
    z.object({
      requestKey: uuid,
      name,
      eventTypes,
      url: z
        .string()
        .trim()
        .min(1, "v.required")
        .max(500)
        .superRefine((v, c) => {
          const r = checkWebhookUrl(v);
          if ("error" in r) c.addIssue({ code: "custom", message: r.error });
        }),
    }),
    input,
  );
  const secret = `whsec_${newToken()}`;
  try {
    await ctxTx(ctx, async (tx) => {
      await tx.query("insert into webhook_endpoints (id, institution_id, name, url, secret, event_types, created_by) values ($1,$2,$3,$4,$5,$6,$7)", [
        d.requestKey,
        ctx.institution.id,
        d.name,
        new URL(d.url).href,
        secret,
        d.eventTypes,
        ctx.user.id,
      ]);
      await audit(tx, ctx.institution.id, "webhook.created", "webhook_endpoint", d.requestKey, { eventTypes: d.eventTypes });
    });
  } catch (e) {
    if (isUniqueViolation(e, "webhook_endpoints_pkey")) throw conflict("integrations.error.alreadyCreated");
    throw e;
  }
  return { id: d.requestKey, secret };
}

/** A removed endpoint stays for its history but never changes again. */
async function lockEndpoint(tx: Queryable, id: string): Promise<EndpointRow["status"]> {
  const w = await one<{ status: EndpointRow["status"] }>(tx, "select status from webhook_endpoints where id=$1 for update", [id]);
  if (!w) throw notFound();
  return w.status;
}

export async function updateEndpoint(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  manage(ctx);
  assertInPlan(ctx);
  const d = parse(z.object({ endpointId: uuid, name, eventTypes }), input);
  await ctxTx(ctx, async (tx) => {
    if ((await lockEndpoint(tx, d.endpointId)) === "removed") throw conflict("integrations.error.endpointRemoved");
    await tx.query("update webhook_endpoints set name=$2, event_types=$3 where id=$1", [d.endpointId, d.name, d.eventTypes]);
    await audit(tx, ctx.institution.id, "webhook.updated", "webhook_endpoint", d.endpointId, { eventTypes: d.eventTypes });
  });
}

/** Changes the plan guard doesn't see, because the same tables also take automatic updates. */
function assertInPlan(ctx: WorkspaceCtx) {
  if (ctx.plan.state === "read_only") throw forbidden("error.planReadOnly");
  if (!planIncludes(ctx.plan.modules, "integrations")) throw forbidden("error.planModule");
}

/** Pausing and removing always work. Removing cancels what is still waiting and can't be undone. */
export async function setEndpointStatus(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertCan(ctx, "integrations.manage");
  const d = parse(z.object({ endpointId: uuid, status: z.enum(["active", "paused", "removed"]) }), input);
  if (d.status === "active") {
    manage(ctx);
    assertInPlan(ctx);
  }
  await ctxTx(ctx, async (tx) => {
    const cur = await lockEndpoint(tx, d.endpointId);
    if (cur === d.status) return;
    if (cur === "removed") throw conflict("integrations.error.endpointRemoved");
    await tx.query("update webhook_endpoints set status=$2, pause_reason=$3 where id=$1", [d.endpointId, d.status, d.status === "paused" ? "manual" : null]);
    if (d.status === "removed")
      await tx.query("update webhook_deliveries set status='cancelled', reason='endpoint_removed', updated_at=clock_timestamp() where endpoint_id=$1 and status='queued'", [d.endpointId]);
    await audit(tx, ctx.institution.id, { active: "webhook.resumed", paused: "webhook.paused", removed: "webhook.removed" }[d.status], "webhook_endpoint", d.endpointId, {});
  });
}

// ───────────── Deliveries ─────────────

export interface DeliveryRow {
  id: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  next_attempt_at: Date;
  response_code: number | null;
  reason: string | null;
  simulated: boolean;
  delivered_at: Date | null;
  created_at: Date;
  type: string;
  /** Exactly what is sent. */
  payload: string;
}
export const DELIVERY_FILTERS = ["failed", "waiting", "delivered", "cancelled"] as const;

export async function getEndpoint(ctx: WorkspaceCtx, endpointId: string, f: { show?: string; page?: number } = {}) {
  manage(ctx);
  if (!uuid.safeParse(endpointId).success) throw notFound();
  const pageSize = 50;
  const page = Math.max(1, Math.floor(f.page || 1));
  const statuses = f.show === "waiting" ? ["queued", "sending"] : (DELIVERY_FILTERS as readonly string[]).includes(f.show ?? "") ? [f.show!] : null;
  return ctxTx(ctx, async (tx) => {
    const endpoint = await one<EndpointRow>(tx, `${ENDPOINT_SQL} where w.id=$1 group by w.id`, [endpointId]);
    if (!endpoint) throw notFound();
    const total = (await one<{ n: number }>(tx, "select count(*)::int as n from webhook_deliveries where endpoint_id=$1 and ($2::text[] is null or status = any($2))", [endpointId, statuses]))!.n;
    const rows = await many<Omit<DeliveryRow, "payload"> & { event_id: string; data: EventData; event_at: Date }>(
      tx,
      `select d.id, d.status, d.attempts, d.next_attempt_at, d.response_code, d.reason, d.simulated, d.delivered_at, d.created_at, e.type, e.id as event_id, e.data, e.created_at as event_at
         from webhook_deliveries d join webhook_events e on e.id=d.event_id
        where d.endpoint_id=$1 and ($2::text[] is null or d.status = any($2)) order by d.created_at desc, d.id limit ${pageSize} offset $3`,
      [endpointId, statuses, (page - 1) * pageSize],
    );
    const deliveries: DeliveryRow[] = rows.map(({ event_id, data, event_at, ...r }) => ({
      ...r,
      payload: JSON.stringify(webhookPayload({ id: event_id, type: r.type, created_at: event_at, institution_id: ctx.institution.id, data }), null, 2),
    }));
    return { endpoint, deliveries, total, page, pageSize };
  });
}

/** Try one failed delivery again, or all of them. The same delivery goes out, with the same id. */
export async function retryDeliveries(ctx: WorkspaceCtx, input: unknown): Promise<{ queued: number }> {
  manage(ctx);
  assertInPlan(ctx);
  const d = parse(z.object({ endpointId: uuid, deliveryId: uuid.optional() }), input);
  return ctxTx(ctx, async (tx) => {
    const status = await lockEndpoint(tx, d.endpointId);
    if (status !== "active") throw conflict(status === "paused" ? "integrations.error.resumeFirst" : "integrations.error.endpointRemoved");
    const rows = await many<{ id: string }>(
      tx,
      "update webhook_deliveries set status='queued', reason=null, next_attempt_at=now(), updated_at=clock_timestamp() where endpoint_id=$1 and status='failed' and ($2::uuid is null or id=$2) returning id",
      [d.endpointId, d.deliveryId ?? null],
    );
    if (rows.length) await audit(tx, ctx.institution.id, "webhook.retried", "webhook_endpoint", d.endpointId, { deliveries: rows.length });
    return { queued: rows.length };
  });
}

/** One event without any record in it, to this endpoint only. */
export async function sendTestEvent(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  manage(ctx);
  assertInPlan(ctx);
  const d = parse(z.object({ endpointId: uuid, requestKey: uuid.default(() => randomUUID()) }), input);
  await ctxTx(ctx, async (tx) => {
    const status = await lockEndpoint(tx, d.endpointId);
    if (status !== "active") throw conflict(status === "paused" ? "integrations.error.resumeFirst" : "integrations.error.endpointRemoved");
    const made = await one(tx, "insert into webhook_events (id, institution_id, type, data) values ($1,$2,$3,'{}') on conflict (id) do nothing returning id", [d.requestKey, ctx.institution.id, WEBHOOK_TEST_EVENT]);
    if (made) await tx.query("insert into webhook_deliveries (institution_id, event_id, endpoint_id) values ($1,$2,$3)", [ctx.institution.id, d.requestKey, d.endpointId]);
  });
}
