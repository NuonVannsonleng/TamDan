import { classListCsv } from "@/server/services/reports";
import { csvExport } from "../../respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/exports/class-list/:sectionId?date&sensitive=1 — sensitive columns only when permitted. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; sectionId: string }> }) {
  const { slug, sectionId } = await params;
  const q = new URL(req.url).searchParams;
  return csvExport(slug, (ctx) => classListCsv(ctx, sectionId, { date: q.get("date") || undefined, includeSensitive: q.get("sensitive") === "1" }));
}
