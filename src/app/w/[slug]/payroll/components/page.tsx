import { randomUUID } from "node:crypto";
import { ListPlus } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { listComponents } from "@/server/services/payroll";
import { formatMoney, formatPercentBp, minorToDecimal } from "@/lib/money";
import { intlLocale } from "@/lib/i18n";
import { datesText } from "../../contracts/parts";
import { archiveComponentAction, endAssignmentAction, updateComponentAction } from "../actions";
import { AssignForm, ComponentForm } from "../client";
import { payrollGate, ReviewNotice } from "../parts";

export const metadata = { title: "Pay components" };

export default async function ComponentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const denied = payrollGate(ctx, t);
  if (denied) return denied;
  const locale = intlLocale(await getLocale());
  const { components, assignments, employees } = await listComponents(ctx);
  const valueText = (c: { method: string; amount_minor: number | null; currency: string | null; percent_bp: number | null }) =>
    c.method === "fixed" ? formatMoney(c.amount_minor!, c.currency!) : t("workforce.payroll.ofBase", { percent: formatPercentBp(c.percent_bp!) });
  const active = components.filter((c) => !c.archived_at);

  return (
    <>
      <PageHeader title={t("workforce.payroll.components")} description={t("workforce.payroll.componentsIntro")} back={{ href: `/w/${slug}/payroll`, label: t("workforce.payroll.title") }} />
      <ReviewNotice t={t} />
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title={t("workforce.payroll.components")} description={t("workforce.payroll.componentsNote")} />
            {components.length === 0 ? (
              <EmptyState icon={ListPlus} title={t("workforce.payroll.noComponents")} body={t("workforce.payroll.noComponentsBody")} />
            ) : (
              <ul className="divide-y divide-line">
                {components.map((c) => (
                  <li key={c.id} className="px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words font-medium">{c.name}</p>
                        <p className="text-sm text-ink-muted">
                          {t(`workforce.payroll.${c.kind}`)} · <span className="tabular-nums">{valueText(c)}</span> · {t("workforce.payroll.assignedCount", { count: c.assigned })}
                        </p>
                      </div>
                      {c.archived_at && <Badge>{t("workforce.payroll.archived")}</Badge>}
                    </div>
                    {!c.archived_at && (
                      <details className="mt-1">
                        <summary className="flex min-h-10 cursor-pointer items-center text-sm text-brand-700">{t("common.edit")}</summary>
                        <div className="space-y-4 pb-2 pt-1">
                          <ActionForm action={updateComponentAction} successMessage={t("common.saved")} className="space-y-3">
                            <input type="hidden" name="slug" value={slug} />
                            <input type="hidden" name="id" value={c.id} />
                            <div className="grid gap-3 sm:grid-cols-2">
                              <TextField name="name" label={t("common.name")} required maxLength={80} defaultValue={c.name} />
                              {c.method === "fixed" ? (
                                <TextField name="amount" label={t("workforce.amountIn", { currency: c.currency })} required inputMode="decimal" defaultValue={minorToDecimal(c.amount_minor!, c.currency!)} />
                              ) : (
                                <TextField name="percent" label={t("workforce.payroll.percentValue")} required inputMode="decimal" defaultValue={formatPercentBp(c.percent_bp!).slice(0, -1)} />
                              )}
                            </div>
                            <SubmitButton size="sm" className="min-h-10">
                              {t("common.save")}
                            </SubmitButton>
                          </ActionForm>
                          <ActionForm action={archiveComponentAction} confirm={t("workforce.payroll.archiveConfirm")}>
                            <input type="hidden" name="slug" value={slug} />
                            <input type="hidden" name="id" value={c.id} />
                            <SubmitButton size="sm" variant="secondary" className="min-h-10">
                              {t("workforce.payroll.archive")}
                            </SubmitButton>
                          </ActionForm>
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title={t("workforce.payroll.assignments")} description={t("workforce.payroll.assignmentsIntro")} />
            {assignments.length === 0 ? (
              <EmptyState icon={ListPlus} title={t("workforce.payroll.noAssignments")} />
            ) : (
              <ul className="divide-y divide-line">
                {assignments.map((a) => {
                  const never = a.end_date !== null && a.end_date < a.start_date;
                  const over = never || (a.end_date !== null && a.end_date < ctx.today);
                  return (
                    <li key={a.id} className="px-4 py-3 sm:px-5">
                      <p className="break-words font-medium">{a.display_name}</p>
                      <p className="break-words text-sm">
                        {a.component_name} · {t(`workforce.payroll.${a.kind}`)} · <span className="tabular-nums">{valueText(a)}</span>
                        {a.overridden && ` · ${t("workforce.payroll.overridden")}`}
                      </p>
                      <p className="text-sm text-ink-muted">{never ? t("workforce.payroll.neverApplied") : datesText(t, a, locale)}</p>
                      {!over && a.person_id !== ctx.personId && (
                        <details>
                          <summary className="flex min-h-10 cursor-pointer items-center text-sm text-brand-700">{t("workforce.payroll.endAssignment")}</summary>
                          <ActionForm action={endAssignmentAction} className="flex flex-wrap items-end gap-3 pb-2">
                            <input type="hidden" name="slug" value={slug} />
                            <input type="hidden" name="id" value={a.id} />
                            <TextField
                              name="endDate"
                              type="date"
                              label={t("workforce.payroll.lastDay")}
                              required
                              defaultValue={a.end_date ?? (a.start_date > ctx.today ? a.start_date : ctx.today)}
                            />
                            <SubmitButton variant="secondary">{t("common.save")}</SubmitButton>
                          </ActionForm>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title={t("workforce.payroll.addComponent")} />
            <div className="p-4 sm:p-5">
              <ComponentForm slug={slug} requestKey={randomUUID()} currency={ctx.institution.currency} />
            </div>
          </Card>
          {active.length > 0 && (
            <Card>
              <CardHeader title={t("workforce.payroll.assign")} description={t("workforce.payroll.assignIntro")} />
              <div className="p-4 sm:p-5">
                <AssignForm
                  slug={slug}
                  requestKey={randomUUID()}
                  today={ctx.today}
                  components={active.map((c) => ({ id: c.id, label: `${c.name} (${valueText(c)})`, method: c.method, currency: c.currency }))}
                  employees={employees.map((e) => ({ id: e.person_id, label: `${e.display_name} (${e.employee_number})` }))}
                />
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
