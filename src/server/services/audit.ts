import type { Queryable } from "../db";
import { systemQuery } from "../db";
import { webhookEventFor } from "@/lib/integrations";

/**
 * Record an audit event. Details must not contain personal data beyond ids and field names
 * (spec: avoid personal information in logs).
 *
 * This is also the one place where webhook events start: see src/lib/integrations.ts for the
 * actions that have one. The event is saved with the caller's work, so a rollback removes both.
 */
export async function audit(
  tx: Queryable | null,
  institutionId: string | null,
  action: string,
  targetType: string | null,
  targetId: string | null,
  details: Record<string, unknown>,
  actorUserId?: string | null,
) {
  const sql = `insert into audit_events (institution_id, actor_user_id, action, target_type, target_id, details)
               values ($1, coalesce($2, nullif(current_setting('app.user_id', true), '')::uuid), $3, $4, $5, $6)`;
  const params = [institutionId, actorUserId ?? null, action, targetType, targetId, JSON.stringify(details)];
  if (tx) await tx.query(sql, params);
  else await systemQuery(sql, params);
  if (tx && institutionId) await queueWebhookEvent(tx, institutionId, action, targetId, details);
}

/**
 * One event and one delivery per active endpoint that asked for it. Without such an endpoint this is
 * a single small query. Otherwise the writes run behind a savepoint, so a problem here can't undo the
 * work being recorded. Nothing is written when the module is off or not in the plan.
 */
async function queueWebhookEvent(tx: Queryable, institutionId: string, action: string, targetId: string | null, details: Record<string, unknown>) {
  const event = webhookEventFor(action, targetId, details);
  if (!event) return;
  const { rows } = await tx.query<{ id: string }>("select id from webhook_endpoints where institution_id=$1 and status='active' and $2 = any(event_types)", [institutionId, event.type]);
  if (!rows.length) return;
  await tx.query("savepoint webhook_event");
  try {
    await tx.query(
      `with e as (
         insert into webhook_events (institution_id, type, data)
         select i.id, $2, $3::jsonb from institutions i cross join lateral plan_status(i.id) p
          where i.id=$1 and coalesce((i.modules->>'integrations')::boolean, true) and (p.modules is null or 'integrations' = any(p.modules))
         returning id)
       insert into webhook_deliveries (institution_id, event_id, endpoint_id) select $1, e.id, x.id from e cross join unnest($4::uuid[]) as x(id)`,
      [institutionId, event.type, JSON.stringify(event.data), rows.map((r) => r.id)],
    );
    await tx.query("release savepoint webhook_event");
  } catch (e) {
    await tx.query("rollback to savepoint webhook_event");
    console.error("[webhooks] event not queued:", (e as Error)?.name);
  }
}
