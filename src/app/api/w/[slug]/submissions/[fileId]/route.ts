// GET /api/w/:slug/submissions/:fileId — download a submitted file. Access is re-checked on every
// request (owner learner, teacher of the section, or grades.view in scope); anyone else gets 404.
// Always served as an attachment with nosniff so browsers never render uploaded content inline.
import { getCurrentUser } from "@/server/auth/session";
import { loadWorkspaceCtx } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getT } from "@/server/i18n";
import { submissionFile } from "@/server/services/submissions";

export const dynamic = "force-dynamic";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

async function text(status: number, key: string) {
  const t = await getT();
  return new Response(t(key), { status, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } });
}

function disposition(filename: string): string {
  const ascii = filename.replace(/[^A-Za-z0-9._-]/g, "_") || "file";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; fileId: string }> }) {
  const { slug, fileId } = await params;
  const user = await getCurrentUser();
  if (!user) return text(404, "error.pageNotFound");
  const ctx = await loadWorkspaceCtx(user, slug);
  if (!ctx) return text(404, "error.pageNotFound");
  try {
    const f = await submissionFile(ctx, fileId);
    return new Response(Buffer.from(f.data), {
      status: 200,
      headers: {
        ...PRIVATE,
        "Content-Type": f.contentType,
        "Content-Length": String(f.data.length),
        "Content-Disposition": disposition(f.filename),
      },
    });
  } catch (e) {
    if (e instanceof AppError) return text(e.code === "forbidden" ? 403 : 404, e.code === "forbidden" ? e.messageKey : "error.notFound");
    console.error("[submission-file] failed:", (e as Error)?.message);
    return text(500, "error.unexpected");
  }
}
