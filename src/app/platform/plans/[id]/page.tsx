import { notFound } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { rowName } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { allPlans, customPlanDraft, getPlan } from "@/server/services/platform-billing";
import type { PlanRow } from "@/server/services/subscriptions";
import { minorToDecimal } from "@/lib/money";
import { PlanForm } from "./plan-form";

/** /platform/plans/new, /platform/plans/new?for=:institution (a custom plan) and /platform/plans/:id */
export default async function EditPlan({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ for?: string }> }) {
  const { id } = await params;
  const forId = id === "new" ? (await searchParams).for : undefined;
  const user = await getCurrentUser();
  const t = await getT();
  const lang = await getLocale();
  let p: PlanRow | null = null;
  let draft: Awaited<ReturnType<typeof customPlanDraft>> | null = null;
  try {
    if (id !== "new") p = await getPlan(user, id);
    else if (forId) draft = await customPlanDraft(user, forId);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const only = draft?.institution.name ?? (p?.institution_id ? (await allPlans(user)).find((x) => x.id === p.id)?.institution_name : null);
  const request = draft?.request;
  return (
    <>
      <PageHeader back={{ href: "/platform/plans", label: t("platform.tab.plans") }} title={p ? rowName(p, lang) : t(draft ? "platform.custom.make" : "platform.plan.add")} description={draft ? undefined : t("platform.plan.editHint")} />
      {only && (
        <Alert tone="info" title={t("platform.custom.onlyFor", { name: only })} className="mb-5 max-w-3xl">
          {request && (
            <>
              <p>{t("platform.custom.wants", { students: request.students, campuses: request.campuses, interval: t(`subscription.interval.${request.billing_interval}`) })}</p>
              {request.note && <p className="whitespace-pre-wrap break-words">{request.note}</p>}
            </>
          )}
          {draft && <p>{t("platform.custom.has", { students: draft.usage.students, campuses: draft.usage.campuses })}</p>}
          <p>{t("platform.custom.offerHint")}</p>
        </Alert>
      )}
      <PlanForm
        custom={draft && { institutionId: draft.institution.id, code: draft.code, students: request?.students ?? null, campuses: request?.campuses ?? null }}
        plan={p && { ...p, priceMonth: minorToDecimal(p.price_month_minor, p.currency), priceYear: minorToDecimal(p.price_year_minor, p.currency) }} />
    </>
  );
}
