"use client";
// Sign-out form that first deletes the registers kept on this device, and asks when marks would be
// lost. Without JavaScript nothing can have been kept, and the form still signs out.
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui";
import { useT } from "@/components/i18n";
import { deviceVault } from "@/lib/offline/browser";

export function SignOutForm({ action, children }: { action: () => Promise<void>; children: ReactNode }) {
  const t = useT();
  const form = useRef<HTMLFormElement>(null);
  const cleared = useRef(false);
  const [ask, setAsk] = useState<{ unsent: number } | "failed" | null>(null);

  const signOut = () => {
    cleared.current = true;
    form.current?.requestSubmit();
    cleared.current = false; // if this fails for lack of a connection, the next try checks again
  };
  const clearDevice = async (evenUnsent: boolean) => {
    try {
      const vault = await deviceVault(false);
      if (vault && !evenUnsent) {
        const r = await vault.load();
        if (r.kind === "ready" && r.pack.unsent) return setAsk({ unsent: r.pack.unsent });
      }
      await vault?.wipe();
    } catch {
      return setAsk("failed");
    }
    signOut();
  };

  return (
    <form
      ref={form}
      action={action}
      onSubmit={(e) => {
        if (cleared.current) return;
        e.preventDefault();
        void clearDevice(false);
      }}
    >
      {children}
      {ask && (
        <div role="alertdialog" aria-labelledby="offline-signout-title" data-testid="offline-signout-ask" className="m-1 rounded-lg border border-warn/30 bg-warn-50 p-3 text-left text-sm text-ink">
          <p id="offline-signout-title" className="font-semibold">
            {ask === "failed" ? t("offline.signOut.failedTitle") : t("offline.signOut.title", { count: ask.unsent })}
          </p>
          <p className="mt-0.5">{t(ask === "failed" ? "offline.signOut.failedBody" : "offline.signOut.body")}</p>
          <div className="mt-2 flex flex-col gap-2">
            <Button variant="secondary" autoFocus onClick={() => setAsk(null)} data-testid="offline-signout-stay">
              {t("offline.signOut.stay")}
            </Button>
            <Button variant="danger" onClick={() => (ask === "failed" ? signOut() : void clearDevice(true))} data-testid="offline-signout-leave">
              {t(ask === "failed" ? "offline.signOut.anyway" : "offline.signOut.leave")}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
