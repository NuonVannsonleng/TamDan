// Downloadable list of import rows that need review or cannot be imported, with reasons.
// Access is checked on every request; the response is never cached.
import { getCurrentUser } from "@/server/auth/session";
import { loadWorkspaceCtx } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getT } from "@/server/i18n";
import { errorListCsv, getImportJob } from "@/server/services/imports";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; jobId: string }> }) {
  const { slug, jobId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return new Response("Not found", { status: 404, headers: NO_STORE });
  const user = await getCurrentUser();
  if (!user) return new Response("Sign in required", { status: 401, headers: NO_STORE });
  const ctx = await loadWorkspaceCtx(user, slug);
  if (!ctx) return new Response("Not found", { status: 404, headers: NO_STORE });
  try {
    const job = await getImportJob(ctx, jobId);
    const t = await getT();
    const tr = (k: string, v?: Record<string, string | number>) =>
      t(k, v?.field ? { ...v, field: t(`people.field.${v.field}`) === `people.field.${v.field}` ? String(v.field) : t(`people.field.${v.field}`) } : v);
    return new Response(errorListCsv(job, tr), {
      headers: {
        ...NO_STORE,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="tamdan-${job.kind}-import-problems.csv"`,
      },
    });
  } catch (e) {
    if (e instanceof AppError) return new Response(e.code === "forbidden" ? "Forbidden" : "Not found", { status: e.code === "forbidden" ? 403 : 404, headers: NO_STORE });
    throw e;
  }
}
