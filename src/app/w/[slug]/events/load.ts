import "server-only";
import { notFound } from "next/navigation";
import type { WorkspaceCtx } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getEvent } from "@/server/services/events";

/** One event for a page; anything the person may not see is the normal 404 page. */
export async function loadEvent(ctx: WorkspaceCtx, eventId: string) {
  try {
    return await getEvent(ctx, eventId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
}
