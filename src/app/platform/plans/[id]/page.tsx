import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { rowName } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { getPlan } from "@/server/services/platform-billing";
import type { PlanRow } from "@/server/services/subscriptions";
import { minorToDecimal } from "@/lib/money";
import { PlanForm } from "./plan-form";

/** /platform/plans/new and /platform/plans/:id */
export default async function EditPlan({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getT();
  const lang = await getLocale();
  let p: PlanRow | null = null;
  if (id !== "new")
    try {
      p = await getPlan(await getCurrentUser(), id);
    } catch (e) {
      if (e instanceof AppError && e.code === "not_found") notFound();
      throw e;
    }
  return (
    <>
      <PageHeader back={{ href: "/platform/plans", label: t("platform.tab.plans") }} title={p ? rowName(p, lang) : t("platform.plan.add")} description={t("platform.plan.editHint")} />
      <PlanForm plan={p && { ...p, priceMonth: minorToDecimal(p.price_month_minor, p.currency), priceYear: minorToDecimal(p.price_year_minor, p.currency) }} />
    </>
  );
}
