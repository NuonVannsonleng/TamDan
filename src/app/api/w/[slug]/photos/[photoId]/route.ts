// GET /api/w/:slug/photos/:photoId — a photo of a school post. Access is checked on every request:
// only people who can see the post get it; everyone else gets 404. Never cached outside the page.
import { getCurrentUser } from "@/server/auth/session";
import { loadWorkspaceCtx } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { feedPhoto } from "@/server/services/feed";

export const dynamic = "force-dynamic";
const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const missing = () => new Response(null, { status: 404, headers: PRIVATE });

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; photoId: string }> }) {
  const { slug, photoId } = await params;
  const user = await getCurrentUser();
  const ctx = user && (await loadWorkspaceCtx(user, slug));
  if (!ctx) return missing();
  try {
    const data = await feedPhoto(ctx, photoId);
    return new Response(Buffer.from(data), { headers: { ...PRIVATE, "Content-Type": "image/jpeg", "Content-Length": String(data.length), "Cross-Origin-Resource-Policy": "same-origin" } });
  } catch (e) {
    if (e instanceof AppError) return missing();
    throw e;
  }
}
