// Sends waiting registers one by one. The server decides everything; this only reports its answers.
import type { SendInput, SendResult } from "./types";
import type { Lock, Vault, Viewer } from "./vault";

export type Transport = (slug: string, input: SendInput) => Promise<SendResult>;

export interface SendReport {
  sessionId: string;
  label: string;
  /** unreachable: no answer. The marks stay, and the same submit key goes with the next attempt. */
  res: SendResult | { result: "unreachable" };
}

export interface SendOptions {
  vault: Vault;
  viewer: Required<Pick<Viewer, "userId" | "institutionId">>;
  transport: Transport;
  /** Shared by all tabs, so two of them don't send at once. */
  lock: Lock;
  /** Automatic sending leaves unfinished registers alone. */
  finishedOnly?: boolean;
  sessionId?: string;
  /** Send as a draft even when finished (after a change of the class list). */
  asDraft?: boolean;
}

export function sendWaiting(o: SendOptions): Promise<SendReport[]> {
  return o.lock("tamdan-offline-send", async () => {
    const reports: SendReport[] = [];
    // Checks the owner again: deletes the copy when someone else is signed in.
    const loaded = await o.vault.load(o.viewer);
    if (loaded.kind !== "ready") return reports;
    const { slug, sessions } = loaded.pack;
    for (const { rev, input } of await o.vault.waiting()) {
      if (o.sessionId ? input.sessionId !== o.sessionId : o.finishedOnly && !input.finished) continue;
      const label = sessions.find((s) => s.sessionId === input.sessionId)?.label ?? "";
      let res: SendResult;
      try {
        res = await o.transport(slug, o.asDraft ? { ...input, finished: false } : input);
      } catch {
        reports.push({ sessionId: input.sessionId, label, res: { result: "unreachable" } });
        break;
      }
      await o.vault.settle(input.sessionId, rev, res);
      reports.push({ sessionId: input.sessionId, label, res });
      if (res.result === "signIn" || (res.result === "refused" && (res.reason === "workspace" || res.reason === "account"))) break;
    }
    return reports;
  });
}
