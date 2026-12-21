import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { loadWorkspaceCtx, type WorkspaceCtx } from "./access/context";
import { getCurrentUser, requireUser } from "./auth/session";
import { AppError } from "./errors";

/**
 * Resolve the workspace for a page. No active membership → 404 (we do not reveal whether the
 * institution exists). Rebuilt on every request; never cached across requests.
 */
export const getWorkspace = cache(async (slug: string): Promise<WorkspaceCtx> => {
  await requireUser(`/w/${slug}`);
  const u = (await getCurrentUser())!;
  const ctx = await loadWorkspaceCtx(u, slug);
  if (!ctx) notFound();
  return ctx;
});

/** For server actions: same check, but throws AppError instead of rendering a page. */
export async function actionWorkspace(slug: string): Promise<WorkspaceCtx> {
  const u = await getCurrentUser();
  if (!u) throw new AppError("unauthenticated", "error.signInAgain");
  const ctx = await loadWorkspaceCtx(u, String(slug));
  if (!ctx) throw new AppError("forbidden", "error.noAccess");
  return ctx;
}
