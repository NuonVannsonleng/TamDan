// GET /platform/verification/:id/document — the photo sent with a waiting request. Operators only;
// everyone else gets 404. Deleted when the request is decided, and never cached.
import { getCurrentUser } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { verificationDocument } from "@/server/services/verification";

export const dynamic = "force-dynamic";
const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const data = await verificationDocument(await getCurrentUser(), (await params).id);
    return new Response(Buffer.from(data), { headers: { ...PRIVATE, "Content-Type": "image/jpeg", "Content-Length": String(data.length), "Cross-Origin-Resource-Policy": "same-origin" } });
  } catch (e) {
    if (e instanceof AppError) return new Response(null, { status: 404, headers: PRIVATE });
    throw e;
  }
}
