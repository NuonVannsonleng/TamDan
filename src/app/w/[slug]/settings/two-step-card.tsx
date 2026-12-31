// The institution's rule for two-step sign-in, and how many of the people it covers have it on.
import { ShieldCheck } from "lucide-react";
import { ActionButton } from "@/components/form";
import { Card, LinkButton } from "@/components/ui";
import type { WorkspaceCtx } from "@/server/access/context";
import { getT } from "@/server/i18n";
import { hasTwoStep, twoStepClosed, twoStepCoverage } from "@/server/services/two-step";
import { twoStepRuleAction } from "./actions";

export async function TwoStepCard({ ctx }: { ctx: WorkspaceCtx }) {
  const t = await getT();
  const { slug, two_step_required: required } = ctx.institution;
  const closed = twoStepClosed();
  const [count, mine] = await Promise.all([twoStepCoverage(ctx), hasTwoStep(ctx.user.id)]);
  return (
    <Card className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
      <ShieldCheck aria-hidden className={required ? "h-12 w-12 text-ok" : "h-12 w-12 text-ink-muted"} />
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="font-semibold text-heading">{t("twoStep.rule.title")}</h2>
        <p className="mt-0.5 text-sm text-ink-muted">{t(required ? "twoStep.rule.on" : "twoStep.rule.off", count)}</p>
        {closed && !required && <p className="mt-0.5 text-sm text-ink-muted">{t(`twoStep.error.${closed}`)}</p>}
      </div>
      {required ? (
        <ActionButton action={twoStepRuleAction} hidden={{ slug, required: "0" }} successMessage={t("twoStep.rule.stopped")}>
          {t("twoStep.rule.stop")}
        </ActionButton>
      ) : closed ? null : mine ? (
        <ActionButton action={twoStepRuleAction} hidden={{ slug, required: "1" }} confirm={t("twoStep.rule.confirm")} successMessage={t("twoStep.rule.saved")}>
          {t("twoStep.rule.require")}
        </ActionButton>
      ) : (
        <LinkButton variant="secondary" href={`/account/two-step?next=${encodeURIComponent(`/w/${slug}/settings`)}`}>
          {t("twoStep.rule.ownFirst")}
        </LinkButton>
      )}
    </Card>
  );
}
