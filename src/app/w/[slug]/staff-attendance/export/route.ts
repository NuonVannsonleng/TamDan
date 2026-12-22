import { staffMonthCsv } from "@/server/services/staff-attendance";
import { csvExport } from "@/app/api/w/[slug]/exports/respond";

export const dynamic = "force-dynamic";

/** GET /w/:slug/staff-attendance/export?month=YYYY-MM&campus — the monthly summary as CSV. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const q = new URL(req.url).searchParams;
  return csvExport(slug, (ctx) => staffMonthCsv(ctx, { month: q.get("month") || undefined, campusId: q.get("campus") }));
}
