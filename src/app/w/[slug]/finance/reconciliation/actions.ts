"use server";
// Closing a reconciliation. The service recomputes the expected amount and re-checks every item.
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { closeReconciliation } from "@/server/services/payments";

export async function closeReconciliationAction(slug: string, input: unknown) {
  return run(async () => closeReconciliation(await actionWorkspace(slug), input));
}
