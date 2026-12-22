import { stockCsv } from "@/server/services/inventory";
import { csvExport } from "../../exports/respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/inventory/stock: stock on hand per item and location in the caller's campuses. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return csvExport(slug, stockCsv);
}
