import { participantsCsv } from "@/server/services/events";
import { csvExport } from "../../../exports/respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/events/:eventId/participants: who registered and who came. Managers of the event only. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; eventId: string }> }) {
  const { slug, eventId } = await params;
  return csvExport(slug, (ctx) => participantsCsv(ctx, eventId));
}
