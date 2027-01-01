import { notFound, redirect } from "next/navigation";
import { PublicShell } from "@/components/brand";
import { getCurrentUser } from "@/server/auth/session";
import { getT } from "@/server/i18n";
import { operatorNeedsTwoStep } from "@/server/access/operator";
import { openCustomRequests } from "@/server/services/platform-billing";
import { countOpenFeedback } from "@/server/services/feedback";
import { countOpenVerifications } from "@/server/services/verification";
import { PlatformTabs } from "./tabs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform console", robots: { index: false } };

/** Everyone but a platform operator gets "not found". Every page and action checks again. */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user?.is_platform_operator) notFound();
  if (operatorNeedsTwoStep(user)) redirect("/account/two-step?why=platform&next=/platform");
  const t = await getT();
  const [plans, verifications, feedback] = await Promise.all([openCustomRequests(user), countOpenVerifications(user), countOpenFeedback(user)]);
  return (
    <PublicShell wide>
      <div className="no-print mb-6">
        <p className="text-sm font-medium text-ink-muted">{t("platform.title")}</p>
        <PlatformTabs waiting={{ "/platform/plans": plans.length, "/platform/verification": verifications, "/platform/feedback": feedback }} />
      </div>
      {children}
    </PublicShell>
  );
}
