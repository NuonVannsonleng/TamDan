"use client";
// Runs wherever someone is signed in: deletes registers that another account, or a workspace this
// person lost, left on the device, and reminds them of marks that are not sent yet.
// On most devices there is no such database and this does nothing.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Smartphone } from "lucide-react";
import { useT } from "@/components/i18n";
import { deviceVault, onDeviceChange } from "@/lib/offline/browser";
import type { LoadResult } from "@/lib/offline/vault";

export function OfflineGuard({ userId, institutionId, memberOf }: { userId: string; institutionId?: string; memberOf: string[] }) {
  const t = useT();
  const pathname = usePathname();
  const [found, setFound] = useState<LoadResult | null>(null);
  const members = memberOf.join(" ");

  useEffect(() => {
    let live = true;
    const check = async () => {
      try {
        const vault = await deviceVault(false);
        const r = await vault?.load({ userId, institutionId, memberOf: members.split(" ") });
        // A deletion is told once and stays visible; later checks find nothing.
        if (live && r) setFound((was) => (r.kind === "empty" && was && was.kind !== "ready" && was.kind !== "otherInstitution" ? was : r));
      } catch {
        /* storage unavailable: nothing can be shown from it either */
      }
    };
    void check();
    const stop = onDeviceChange(() => void check(), true);
    return () => {
      live = false;
      stop();
    };
  }, [userId, institutionId, members]);

  let text: string | null = null;
  let href: string | null = null;
  if (found?.kind === "otherUser") text = t("offline.notice.otherUser");
  else if (found?.kind === "unreadable") text = t("offline.notice.unreadable");
  else if (found?.kind === "accessEnded") text = t("offline.notice.workspaceEnded", { count: found.unsent });
  else if (found?.kind === "otherInstitution") {
    text = t("offline.guard.unsentOther", { name: found.institutionName, count: found.unsent });
    href = `/w/${found.slug}/attendance`;
  } else if (found?.kind === "ready" && found.pack.unsent) {
    text = t("offline.guard.unsent", { count: found.pack.unsent });
    href = `/w/${found.pack.slug}/attendance`;
  }
  if (!text || pathname === href) return null; // the registers page shows its own card
  return (
    <div role="status" data-testid="offline-guard" className="no-print mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warn/20 bg-warn-50 px-4 py-2 text-sm text-warn">
      <Smartphone aria-hidden className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">{text}</span>
      {href && (
        // Full navigation: it may lead to another workspace.
        <a href={href} className="inline-flex min-h-10 items-center font-semibold underline underline-offset-2">
          {t("offline.guard.open")}
        </a>
      )}
    </div>
  );
}
