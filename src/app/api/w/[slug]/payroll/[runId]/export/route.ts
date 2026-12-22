import { payrollCsv } from "@/server/services/payroll";
import { csvExport } from "../../../exports/respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/payroll/:runId/export — an approved run as CSV. Every download is audited. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; runId: string }> }) {
  const { slug, runId } = await params;
  return csvExport(slug, (ctx) => payrollCsv(ctx, runId));
}
