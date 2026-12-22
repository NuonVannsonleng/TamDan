import "server-only";
import { notFound } from "next/navigation";
import type { WorkspaceCtx } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getCertificate } from "@/server/services/certificates";

/** One certificate for a page; anything the person may not see is the normal 404 page. */
export async function loadCertificate(ctx: WorkspaceCtx, id: string) {
  try {
    return await getCertificate(ctx, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
}
