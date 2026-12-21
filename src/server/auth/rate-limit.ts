import { systemQuery } from "../db";
import { AppError } from "../errors";

/** Fixed-window rate limit stored in the database (works across server restarts). */
export async function rateLimit(key: string, max: number, windowSeconds: number) {
  const rows = await systemQuery<{ count: number }>(
    `insert into rate_limits (key, window_start, count) values ($1, now(), 1)
     on conflict (key) do update set
       count = case when rate_limits.window_start < now() - make_interval(secs => $2) then 1 else rate_limits.count + 1 end,
       window_start = case when rate_limits.window_start < now() - make_interval(secs => $2) then now() else rate_limits.window_start end
     returning count`,
    [key, windowSeconds],
  );
  if ((rows[0]?.count ?? 0) > max) throw new AppError("rate_limited", "error.rateLimited");
}
