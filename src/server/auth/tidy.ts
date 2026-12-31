import { systemQuery } from "../db";

/**
 * Removes what sign-in no longer needs: counters with network addresses after a day (the longest limit is
 * one hour), and ended sign-ins and used links after 30 days. The privacy page promises these times.
 */
export async function tidySignIns(): Promise<void> {
  await systemQuery("delete from rate_limits where window_start < now() - interval '1 day'");
  await systemQuery("delete from auth_sessions where least(expires_at, coalesce(revoked_at, 'infinity')) < now() - interval '30 days'");
  await systemQuery("delete from auth_tokens where least(expires_at, coalesce(used_at, 'infinity')) < now() - interval '30 days'");
}
