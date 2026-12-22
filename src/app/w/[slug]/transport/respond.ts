import "server-only";
import { run } from "@/server/action";
import type { ActionResult } from "@/server/errors";
import { getLocale } from "@/server/i18n";
import { isIsoDate } from "@/lib/dates";
import { fmtDate } from "../attendance/format";

/** Like run(), and puts the numbers, names and dates of a refusal into its message. */
export async function respond<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  const r = await run(fn);
  if (r.ok || !r.error.data) return r;
  const locale = await getLocale();
  let message = r.error.message;
  for (const [k, v] of Object.entries(r.error.data)) message = message.split(`{${k}}`).join(isIsoDate(v) ? fmtDate(locale, v) : String(v ?? ""));
  return { ok: false, error: { ...r.error, message } };
}
