import { notFound } from "next/navigation";
import { Archive, CheckCircle2, Copy, FileText, Receipt, Trash2 } from "lucide-react";
import { Alert, Card, CardHeader, DefList, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { canManageDefinitions, getPlan, planOptions } from "@/server/services/fees";
import { intlLocale } from "@/lib/i18n";
import { formatPercentBp, minorToDecimal } from "@/lib/money";
import { Denied, Money, PlanStatusBadge, fmtDate } from "../../invoices/ui";
import { cellTd, cellTh } from "../../invoices/lines";
import { copyPlanAction, deletePlanAction, setPlanStatusAction } from "../actions";
import { PlanForm } from "../plan-form";
import { CopyPlanButton } from "./copy-button";

export async function generateMetadata() {
  return { title: (await getT())("fees.plan.one") };
}

export default async function PlanPage({ params }: { params: Promise<{ slug: string; planId: string }> }) {
  const { slug, planId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("fees.plan.one")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  let plan: Awaited<ReturnType<typeof getPlan>>;
  try {
    plan = await getPlan(ctx, planId);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const base = `/w/${slug}/finance`;
  const canEdit = canManageDefinitions(ctx);
  const options = canEdit && plan.status !== "archived" ? await planOptions(ctx) : null;
  const opt = (r: { id: string; name: string }) => ({ value: r.id, label: r.name });
  // A closed period or archived programme stays selectable on a plan that already uses it.
  const withCurrent = (list: { id: string; name: string }[], id: string | null, name: string | null) => (id && name && !list.some((x) => x.id === id) ? [{ id, name }, ...list] : list).map(opt);
  const hidden = { slug, planId, version: String(plan.version) };

  return (
    <>
      <PageHeader
        title={plan.name}
        description={plan.description ?? undefined}
        back={{ href: `${base}/plans`, label: t("fees.plan.title") }}
        actions={
          <>
            {plan.status === "active" && can(ctx, "fees.manage") && (
              <LinkButton href={`${base}/plans/${planId}/bill`}>
                <Receipt aria-hidden className="h-4 w-4" />
                {t("fees.bill.action")}
              </LinkButton>
            )}
            {plan.status === "draft" && canEdit && (
              <ActionButton action={setPlanStatusAction} hidden={{ ...hidden, to: "active" }} variant="primary" size="md" confirm={t("fees.plan.activateConfirm")}>
                <CheckCircle2 aria-hidden className="h-4 w-4" />
                {t("fees.plan.activate")}
              </ActionButton>
            )}
            {canEdit && (
              <CopyPlanButton action={copyPlanAction} slug={slug} planId={planId} name={plan.name}>
                <Copy aria-hidden className="h-4 w-4" />
                {t("fees.plan.copy")}
              </CopyPlanButton>
            )}
          </>
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title={t("fees.plan.details")} actions={<PlanStatusBadge status={plan.status} t={t} />} />
          <div className="space-y-4 p-4 sm:p-5">
            <DefList
              items={[
                [t("fees.currency"), plan.currency],
                [t("fees.plan.period"), plan.period_name],
                [t("fees.plan.program"), plan.program_name],
                [t("fees.plan.billed"), String(plan.billed)],
              ]}
            />
            {plan.billed > 0 && (
              <LinkButton href={`${base}/invoices?plan=${planId}&filter=all`} variant="secondary">
                <FileText aria-hidden className="h-4 w-4" />
                {t("fees.plan.showInvoices")}
              </LinkButton>
            )}
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title={t("fees.items.title")} />
          <div className="space-y-5 p-4 sm:p-5">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{t("fees.items.title")}</caption>
              <thead>
                <tr>
                  <th scope="col" className={cellTh}>
                    {t("fees.lines.description")}
                  </th>
                  <th scope="col" className={`${cellTh} text-right`}>
                    {t("fees.lines.amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {plan.items.map((i, n) => (
                  <tr key={n}>
                    <td className={`${cellTd} break-words`}>
                      {i.label}
                      {!i.scholarshipApplies && <span className="block text-xs text-ink-muted">{t("fees.items.noScholarship")}</span>}
                    </td>
                    <td className={`${cellTd} text-right`}>
                      <Money minor={i.amountMinor} currency={plan.currency} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="px-3 py-2 text-left font-semibold">
                    {t("fees.amounts.total")}
                  </th>
                  <td className="px-3 py-2 text-right font-semibold">
                    <Money minor={plan.total_minor} currency={plan.currency} />
                  </td>
                </tr>
              </tfoot>
            </table>
            <table className="w-full border-collapse text-sm">
              <caption className="mb-1 text-left text-sm font-semibold text-ink">{t("fees.schedule.title")}</caption>
              <thead>
                <tr>
                  <th scope="col" className={cellTh}>
                    {t("fees.schedule.dueDate")}
                  </th>
                  <th scope="col" className={`${cellTh} text-right`}>
                    {t("fees.schedule.percent")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {plan.installments.map((s) => (
                  <tr key={s.dueDate}>
                    <td className={cellTd}>{fmtDate(s.dueDate, locale)}</td>
                    <td className={`${cellTd} text-right tabular-nums`}>{formatPercentBp(s.shareBp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {plan.status === "archived" && (
        <Alert tone="info" className="mt-4">
          {t("fees.plan.archivedNotice")}
        </Alert>
      )}

      {options && (
        <Card className="mt-4">
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium sm:px-5">{t("fees.plan.edit")}</summary>
            <div className="border-t border-line p-4 sm:p-6">
              <PlanForm
                slug={slug}
                planId={planId}
                version={plan.version}
                locked={plan.locked}
                periods={withCurrent(options.periods, plan.period_id, plan.period_name)}
                programs={withCurrent(options.programs, plan.program_id, plan.program_name)}
                initial={{
                  name: plan.name,
                  currency: plan.currency,
                  periodId: plan.period_id ?? "",
                  programId: plan.program_id ?? "",
                  description: plan.description ?? "",
                  items: plan.items.map((i) => ({ label: i.label, amount: minorToDecimal(i.amountMinor, plan.currency), scholarshipApplies: i.scholarshipApplies })),
                  installments: plan.installments.map((s) => ({ dueDate: s.dueDate, percent: formatPercentBp(s.shareBp).replace("%", "") })),
                }}
              />
            </div>
          </details>
        </Card>
      )}

      {canEdit && plan.status !== "archived" && (
        <div className="mt-4">
          {plan.status === "draft" ? (
            <ActionButton action={deletePlanAction} hidden={{ slug, planId }} size="md" confirm={t("fees.plan.deleteConfirm")} redirectTo={`${base}/plans`}>
              <Trash2 aria-hidden className="h-4 w-4" />
              {t("fees.plan.delete")}
            </ActionButton>
          ) : (
            <ActionButton action={setPlanStatusAction} hidden={{ ...hidden, to: "archived" }} size="md" confirm={t("fees.plan.archiveConfirm")}>
              <Archive aria-hidden className="h-4 w-4" />
              {t("fees.plan.archive")}
            </ActionButton>
          )}
        </div>
      )}
    </>
  );
}
