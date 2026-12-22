import { calendarResponse } from "@/server/services/calendar-feed";

export const dynamic = "force-dynamic";

/** GET /api/calendar/<token>.ics: one person's own timetable. The address itself is the secret. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  return calendarResponse((await params).file);
}
