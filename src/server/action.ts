import "server-only";
import { after } from "next/server";
import { AppError, type ActionResult } from "./errors";
import { getT } from "./i18n";

/** Wrap a server action body: AppErrors become typed results with translated messages. */
export async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    // Vercel has no process that keeps running, so due messages go out after someone does something.
    if (process.env.VERCEL) after(async () => void (await (await import("./worker")).runDueWork()));
    return { ok: true, data };
  } catch (e) {
    // Next.js uses thrown errors for redirect()/notFound(); let those through.
    const digest = (e as { digest?: string })?.digest;
    if (typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR"))) throw e;
    const t = await getT();
    if (e instanceof AppError) {
      const fields = e.fields ? Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [k, t(v)])) : undefined;
      return { ok: false, error: { code: e.code, message: t(e.messageKey), fields, data: e.data } };
    }
    console.error("[action] unexpected error:", (e as Error)?.message);
    return { ok: false, error: { code: "conflict", message: t("error.unexpected") } };
  }
}

export function formObject(fd: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string" && !k.startsWith("$ACTION")) o[k] = v;
  return o;
}
