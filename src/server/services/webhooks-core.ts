// Delivery engine for webhooks (phase 5). Events are written by audit() inside the transaction of the
// work they report; deliverWebhooks() sends them afterwards, from the background worker.
//
// Same rules as messaging-core.ts: a delivery is claimed under a row lock with a lease, tried five
// times with growing pauses, and then stays visible as failed with its reason. Its id never changes,
// so a receiver can recognise a repeat after a lost answer. A delivered one never goes out again.
import { createHmac } from "node:crypto";
import { dbNow, many, systemQuery, systemTx } from "../db";
import { webhookPayload, type EventData } from "@/lib/integrations";
import { audit } from "./audit";
import { currentSender, type WebhookResult, type WebhookSender } from "./webhook-sender";

export const MAX_ATTEMPTS = 5;
/** Minutes to wait after attempt 1, 2, 3 and 4. */
const BACKOFF_MINUTES = [1, 5, 30, 120];
/** Longer than a whole run can take: `limit` deliveries, PARALLEL at a time, 10 seconds each. */
const LEASE_SECONDS = 180;
const PARALLEL = 10;
/** An endpoint is paused when its last deliveries, this many in a row, all failed for good. */
export const PAUSE_AFTER_FAILURES = 5;

export type WebhookDeliveryStatus = "queued" | "sending" | "delivered" | "failed" | "cancelled";

/**
 * Signature header value. The signed text is the time in seconds, a dot and the exact body, so an old
 * request can't be replayed with a new time. Verification example: docs/API.md.
 */
export function signWebhook(secret: string, seconds: number, body: string): string {
  return `t=${seconds},v1=${createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex")}`;
}

export interface WebhookRun {
  delivered: number;
  retrying: number;
  failed: number;
  cancelled: number;
}

interface Claimed {
  id: string;
  institution_id: string;
  event_id: string;
  endpoint_id: string;
  attempts: number;
}

/**
 * Send webhook deliveries that are due. Runs with server privileges across institutions, and is safe
 * to run from several processes at once. `now` and `sender` are for tests.
 */
export async function deliverWebhooks(opts: { limit?: number; now?: Date; sender?: WebhookSender; institutionId?: string } = {}): Promise<WebhookRun> {
  const sender = opts.sender ?? currentSender();
  const now = opts.now ?? (await dbNow());
  const out: WebhookRun = { delivered: 0, retrying: 0, failed: 0, cancelled: 0 };
  // Deliveries of a paused endpoint wait until it is resumed.
  const claimed = await systemTx((tx) =>
    many<Claimed>(
      tx,
      `update webhook_deliveries d set status='sending', attempts=d.attempts+1, lease_until=$1::timestamptz + make_interval(secs => ${LEASE_SECONDS}), updated_at=clock_timestamp()
        where d.id in (
          select x.id from webhook_deliveries x join webhook_endpoints w on w.id=x.endpoint_id
           where ((x.status='queued' and x.next_attempt_at <= $1) or (x.status='sending' and x.lease_until < $1))
             and w.status <> 'paused' and ($3::uuid is null or x.institution_id=$3)
           order by x.next_attempt_at, x.created_at limit $2 for update of x skip locked)
        returning d.id, d.institution_id, d.event_id, d.endpoint_id, d.attempts`,
      [now, Math.min(opts.limit ?? 50, 100), opts.institutionId ?? null],
    ),
  );
  for (let i = 0; i < claimed.length; i += PARALLEL) await Promise.all(claimed.slice(i, i + PARALLEL).map((d) => deliverOne(d, sender, now, out)));
  return out;
}

async function deliverOne(d: Claimed, sender: WebhookSender, now: Date, out: WebhookRun) {
  // Asked again right before sending: the endpoint or the module may have been switched off since.
  const [e] = await systemQuery<{ url: string; secret: string; endpoint: string; type: string; data: EventData; created_at: Date; allowed: boolean }>(
    `select w.url, w.secret, w.status as endpoint, e.type, e.data, e.created_at,
            (i.status='active' and coalesce((i.modules->>'integrations')::boolean, true) and (p.modules is null or 'integrations' = any(p.modules))) as allowed
       from webhook_events e join webhook_endpoints w on w.id=$2 join institutions i on i.id=e.institution_id cross join lateral plan_status(i.id) p
      where e.id=$1`,
    [d.event_id, d.endpoint_id],
  );
  if (e.endpoint !== "active" || !e.allowed) {
    const paused = e.endpoint === "paused";
    await systemQuery("update webhook_deliveries set status=$3, reason=$4, attempts=attempts-1, lease_until=null, updated_at=clock_timestamp() where id=$1 and status='sending' and attempts=$2", [
      d.id,
      d.attempts,
      paused ? "queued" : "cancelled",
      paused ? null : e.endpoint === "removed" ? "endpoint_removed" : "module_off",
    ]);
    if (!paused) out.cancelled++;
    return;
  }
  const body = JSON.stringify(webhookPayload({ ...e, id: d.event_id, institution_id: d.institution_id }));
  let res: WebhookResult;
  try {
    res = await sender.send({
      url: e.url,
      body,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": "TamDan-Webhooks/1",
        "TamDan-Event": e.type,
        "TamDan-Delivery": d.id,
        "TamDan-Signature": signWebhook(e.secret, Math.floor(now.getTime() / 1000), body),
      },
    });
  } catch {
    // The error text may hold the address, so only a code is kept.
    res = { outcome: "temporary", reason: "connection" };
  }
  await settle(d, res, sender, now, out);
}

async function settle(d: Claimed, res: WebhookResult, sender: WebhookSender, now: Date, out: WebhookRun) {
  const retry = res.outcome === "temporary" && d.attempts < MAX_ATTEMPTS;
  const status: WebhookDeliveryStatus = res.outcome === "delivered" ? "delivered" : retry ? "queued" : "failed";
  const next = retry ? new Date(now.getTime() + BACKOFF_MINUTES[Math.min(d.attempts, BACKOFF_MINUTES.length) - 1] * 60_000) : now;
  const saved = await systemTx(async (tx) => {
    // "attempts" also proves that this is still our claim, not one taken over after the lease ended.
    const rows = await many<{ id: string }>(
      tx,
      `update webhook_deliveries set status=$3, reason=$4, response_code=$5, simulated=$6, next_attempt_at=$7, delivered_at=case when $3='delivered' then clock_timestamp() end,
              lease_until=null, updated_at=clock_timestamp()
        where id=$1 and status='sending' and attempts=$2 returning id`,
      [d.id, d.attempts, status, res.outcome === "delivered" ? null : res.reason, res.code ?? null, sender.simulated, next],
    );
    if (!rows.length) return false;
    if (status === "failed") {
      const paused = await many<{ id: string }>(
        tx,
        `update webhook_endpoints set status='paused', pause_reason='repeated_failures'
          where id=$1 and status='active'
            and (select count(*) from (select status from webhook_deliveries where institution_id=$2 and endpoint_id=$1 and status in ('delivered','failed')
                                        order by updated_at desc limit ${PAUSE_AFTER_FAILURES}) x where x.status='failed') >= ${PAUSE_AFTER_FAILURES}
          returning id`,
        [d.endpoint_id, d.institution_id],
      );
      if (paused.length) await audit(tx, d.institution_id, "webhook.auto_paused", "webhook_endpoint", d.endpoint_id, { failures: PAUSE_AFTER_FAILURES });
    }
    return true;
  });
  if (!saved) return;
  if (status === "delivered") out.delivered++;
  else if (status === "queued") out.retrying++;
  else out.failed++;
}
