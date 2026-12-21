// Outcome badge (text + icon, never colour alone). Server-safe.
import { CheckCircle2, CircleDashed, Clock3 } from "lucide-react";
import { Badge } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import type { Outcome } from "@/server/services/competencies";

export function OutcomeBadge({ outcome, t }: { outcome: Outcome | null | undefined; t: TFn }) {
  if (outcome === "competent")
    return (
      <Badge tone="ok" icon={CheckCircle2}>
        {t("competencies.outcome.competent")}
      </Badge>
    );
  if (outcome === "not_yet_competent")
    return (
      <Badge tone="warn" icon={Clock3}>
        {t("competencies.outcome.not_yet_competent")}
      </Badge>
    );
  return <Badge icon={CircleDashed}>{t("competencies.outcome.none")}</Badge>;
}
