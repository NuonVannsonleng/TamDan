import { paymentsCsv } from "@/server/services/payments";
import { csvExport } from "../../exports/respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/payments/export?from&to&method&state&q — same filters as the payments list. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const q = new URL(req.url).searchParams;
  const opt = (k: string) => q.get(k) || undefined;
  return csvExport(slug, (ctx) =>
    paymentsCsv(ctx, { from: q.get("from") || `${ctx.today.slice(0, 8)}01`, to: q.get("to") || ctx.today, method: opt("method"), state: opt("state"), q: opt("q") }),
  );
}
