import type { Queryable } from "../db";
import { systemQuery } from "../db";

/**
 * Record an audit event. Details must not contain personal data beyond ids and field names
 * (spec: avoid personal information in logs).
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
}
