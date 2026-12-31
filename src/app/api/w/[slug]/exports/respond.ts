import "server-only";
import { getCurrentUser } from "@/server/auth/session";
import { loadWorkspaceCtx, type WorkspaceCtx } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getT } from "@/server/i18n";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

async function text(status: number, key: string) {
  const t = await getT();
  return new Response(t(key), { status, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } });
}

export function attachment({ filename, body, type }: Download): Response {
  // Filenames are built from ASCII slugs and validated dates; strip anything else defensively.
  const safe = filename.replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(body, { headers: { ...PRIVATE, "Content-Type": `${type}; charset=utf-8`, "Content-Disposition": `attachment; filename="${safe}"` } });
}

interface Download {
  filename: string;
  body: string;
  type: string;
}

/** CSV, the usual case. */
export const csvExport = (slug: string, fn: (ctx: WorkspaceCtx) => Promise<{ filename: string; csv: string }>) =>
  download(slug, async (ctx) => {
    const { filename, csv } = await fn(ctx);
    return { filename, body: csv, type: "text/csv" };
  });

/**
 * Build the workspace context inside the handler (permissions are checked at the time of export),
 * run the export, and return a download. No membership → 404, like workspace pages.
 */
export async function download(slug: string, fn: (ctx: WorkspaceCtx) => Promise<Download>): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return text(404, "error.pageNotFound");
  const ctx = await loadWorkspaceCtx(user, slug);
  if (!ctx) return text(404, "error.pageNotFound");
  try {
    return attachment(await fn(ctx));
  } catch (e) {
    if (e instanceof AppError) {
      if (e.code === "validation") return text(400, "reports.error.badFilters");
      if (e.code === "not_found") return text(404, "error.notFound");
      if (e.code === "forbidden") return text(403, e.messageKey);
      if (e.code === "unauthenticated") return text(401, "error.signInAgain");
    }
    console.error("[export] failed:", (e as Error)?.message);
    return text(500, "error.unexpected");
  }
}
