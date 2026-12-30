import { notFound } from "next/navigation";
import { PublicShell } from "@/components/brand";
import { getCurrentUser } from "@/server/auth/session";
import { getT } from "@/server/i18n";
import { openCustomRequests } from "@/server/services/platform-billing";
import { PlatformTabs } from "./tabs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform console", robots: { index: false } };

/** Everyone but a platform operator gets "not found". Every page and action checks again. */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user?.is_platform_operator) notFound();
  const t = await getT();
  const waiting = (await openCustomRequests(user)).length;
  return (
    <PublicShell wide>
      <div className="no-print mb-6">
        <p className="text-sm font-medium text-ink-muted">{t("platform.title")}</p>
        <PlatformTabs waiting={waiting} />
      </div>
      {children}
    </PublicShell>
  );
}
