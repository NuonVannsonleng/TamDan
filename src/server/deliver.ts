import "server-only";
import { after } from "next/server";
import type { WorkspaceCtx } from "./access/context";
import { deliverAll } from "./services/messaging-core";

/** After the current response: send what was just queued instead of waiting for the next worker run. */
export function deliverSoon(institutionId: string) {
  after(async () => {
    try {
      await deliverAll({ institutionId });
    } catch (e) {
      console.error("[messaging] delivery run failed:", (e as Error)?.name);
    }
  });
}

/** The same after something that may have made an automatic notice. */
export function noticesSoon(ctx: WorkspaceCtx) {
  if (ctx.institution.auto_notices.length) deliverSoon(ctx.institution.id);
}
