"use server";
import { run } from "@/server/action";
import { noticesSoon } from "@/server/deliver";
import { AppError } from "@/server/errors";
import { getCurrentUser } from "@/server/auth/session";
import { actionWorkspace } from "@/server/workspace";
import { prepareOffline, sendOffline } from "@/server/services/offline";
import type { SendInput, SendResult } from "@/lib/offline/types";

export async function prepareOfflineAction(slug: string) {
  return run(async () => prepareOffline(await actionWorkspace(slug)));
}

/** Refusals the device must act on are results, not messages (see SendResult). */
export async function sendOfflineAction(slug: string, input: SendInput) {
  return run(async (): Promise<SendResult> => {
    const u = await getCurrentUser();
    if (!u) return { result: "signIn" };
    if (u.id !== input?.userId) return { result: "refused", reason: "account" };
    try {
      const ctx = await actionWorkspace(slug);
      const r = await sendOffline(ctx, input);
      noticesSoon(ctx);
      return r;
    } catch (e) {
      if (e instanceof AppError && e.messageKey === "error.noAccess") return { result: "refused", reason: "workspace" };
      throw e;
    }
  });
}

export async function currentUserIdAction(): Promise<string | null> {
  return (await getCurrentUser())?.id ?? null;
}
