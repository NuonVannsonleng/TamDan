"use client";
// Right after signing in, before any page opens: registers of another account leave the device.
// OfflineGuard repeats the check inside the workspace.
import type { ActionResult } from "@/server/errors";
import { currentUserIdAction } from "@/app/offline/actions";
import { deviceVault } from "@/lib/offline/browser";

export const clearingOtherAccounts =
  <T>(signIn: (fd: FormData) => Promise<ActionResult<T>>) =>
  async (fd: FormData): Promise<ActionResult<T>> => {
    const res = await signIn(fd);
    if (res.ok) {
      try {
        const vault = await deviceVault(false);
        const userId = vault && (await currentUserIdAction());
        if (userId) await vault.load({ userId });
      } catch {
        /* the guard tries again on the next page */
      }
    }
    return res;
  };
