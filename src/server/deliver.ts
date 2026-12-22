import "server-only";
import { after } from "next/server";
import { deliverDue } from "./services/messaging-core";

/** After the current response: send what was just queued instead of waiting for the next worker run. */
export function deliverSoon(institutionId: string) {
  after(async () => {
    try {
      await deliverDue({ institutionId });
    } catch (e) {
      console.error("[messaging] delivery run failed:", (e as Error)?.name);
    }
  });
}
