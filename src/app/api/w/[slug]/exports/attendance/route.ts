import { attendanceReportCsv } from "@/server/services/reports";
import { csvExport } from "../respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/exports/attendance?from&to&campusId&sectionId — same filters as the printed report. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const q = new URL(req.url).searchParams;
  const opt = (k: string) => q.get(k) || undefined;
  return csvExport(slug, (ctx) =>
    attendanceReportCsv(ctx, {
      from: q.get("from") || `${ctx.today.slice(0, 8)}01`,
      to: q.get("to") || ctx.today,
      campusId: opt("campusId"),
      sectionId: opt("sectionId"),
    }),
  );
}
