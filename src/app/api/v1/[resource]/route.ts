import { apiResponse } from "@/server/services/public-api";

export const dynamic = "force-dynamic";

/** GET /api/v1/{students,employees,classes,enrollments,attendance}: read-only API, see docs/API.md. */
export async function GET(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  return apiResponse(req, (await params).resource);
}
