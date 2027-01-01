import { CircleAlert, CircleCheck, Eye } from "lucide-react";
import { Badge, Card, PageHeader } from "@/components/ui";
import { LEGAL_REVIEWED_ON } from "@/app/(public)/legal-text";
import { getCurrentUser } from "@/server/auth/session";
import { getT } from "@/server/i18n";
import { EmailCard } from "./email-card";
import { PaymentsCard } from "./payments-card";
import { emailOverview, liveChecks, paymentOverview, type LiveCheckState } from "@/server/services/live-check";

const LOOK = {
  fix: { tone: "warn", icon: CircleAlert },
  look: { tone: "navy", icon: Eye },
  ok: { tone: "ok", icon: CircleCheck },
} as const;
const ORDER: LiveCheckState[] = ["fix", "look", "ok"];

export default async function ReadyPage() {
  const t = await getT();
  const user = await getCurrentUser();
  const checks = await liveChecks(user, !!LEGAL_REVIEWED_ON);
  const count = (s: LiveCheckState) => checks.filter((c) => c.state === s).length;
  return (
    <>
      <PageHeader title={t("platform.ready.title")} description={t("platform.ready.intro")} />
      <p className="mb-4 font-medium" role="status">
        {t("platform.ready.count", { fix: count("fix"), look: count("look"), ok: count("ok") })}
      </p>
      <Card className="max-w-3xl">
        <ul className="divide-y divide-line">
          {[...checks].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)).map((c) => (
            <li key={c.id} className="flex flex-col gap-2 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:px-5">
              <div className="min-w-0">
                <h2 className="font-medium text-heading">{t(`platform.ready.${c.id}`)}</h2>
                {c.state !== "ok" && <p className="mt-1 text-sm text-ink-muted">{t(`platform.ready.${c.id}How`)}</p>}
              </div>
              <span className="shrink-0">
                <Badge {...LOOK[c.state]}>{t(`platform.ready.state.${c.state}`)}</Badge>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <EmailCard state={await emailOverview(user)} />
      <PaymentsCard state={paymentOverview(user)} />
      <p className="mt-4 max-w-3xl text-sm text-ink-muted">{t("platform.ready.limits")}</p>
    </>
  );
}
