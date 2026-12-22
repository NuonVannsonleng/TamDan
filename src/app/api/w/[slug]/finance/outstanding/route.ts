import { outstandingCsv } from "@/server/services/fees";
import { csvExport } from "../../exports/respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/finance/outstanding: open invoice balances in the caller's campuses. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return csvExport(slug, outstandingCsv);
}
