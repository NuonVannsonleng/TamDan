import { notFound } from "next/navigation";
import { CalendarOff } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { canEditLeaveRules, getLeaveSettings, listLeaveTypes, type LeaveType } from "@/server/services/leave";
import { intlLocale, type TFn } from "@/lib/i18n";
import { LeaveModuleOff, LeaveTabs, dayCount } from "../parts";
import { archiveLeaveTypeAction, saveLeaveSettingsAction, saveLeaveTypeAction } from "../actions";

export async function generateMetadata() {
  return { title: (await getT())("leave.settings.title") };
}

export default async function LeaveSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.settings.title")} t={t} />;
  if (!can(ctx, "leave.manage")) notFound();
  const [settings, all] = await Promise.all([getLeaveSettings(ctx), listLeaveTypes(ctx, { includeArchived: true })]);
  const edit = canEditLeaveRules(ctx);
  const active = all.filter((x) => !x.archived);
  const archived = all.filter((x) => x.archived);
  const months = Array.from({ length: 12 }, (_, i) => ({
    value: String(i + 1),
    label: new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, i, 1))),
  }));

  return (
    <>
      <PageHeader title={t("leave.settings.title")} description={t("leave.settings.intro")} />
      <LeaveTabs ctx={ctx} active="settings" t={t} />
      {!edit && (
        <Alert tone="info" className="mb-4">
          {t("leave.settings.readOnly")}
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader title={t("leave.settings.types")} />
            {active.length === 0 ? (
              <EmptyState icon={CalendarOff} title={t("leave.settings.empty")} body={edit ? t("leave.settings.emptyBody") : undefined} />
            ) : (
              <ul className="divide-y divide-line">
                {active.map((x) => (
                  <li key={x.id} className="px-4 py-3 sm:px-5">
                    <TypeSummary x={x} t={t} />
                    {edit && (
                      <details className="mt-2">
                        <summary className={buttonClass("secondary", "sm", "min-h-10 cursor-pointer")}>{t("leave.settings.edit", { name: x.name })}</summary>
                        <div className="mt-3 space-y-3 rounded-lg border border-line bg-surface p-3">
                          <TypeForm slug={slug} x={x} t={t} />
                          <ActionButton size="md" action={archiveLeaveTypeAction} confirm={t("leave.settings.archiveConfirm")} hidden={{ slug, id: x.id, archived: "1" }}>
                            {t("leave.settings.archive")}
                          </ActionButton>
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {archived.length > 0 && (
            <Card>
              <CardHeader title={t("leave.settings.archived")} />
              <ul className="divide-y divide-line">
                {archived.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                    <TypeSummary x={x} t={t} />
                    {edit && (
                      <ActionButton size="md" action={archiveLeaveTypeAction} hidden={{ slug, id: x.id, archived: "0" }}>
                        {t("leave.settings.restore")}
                      </ActionButton>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          {edit && (
            <Card>
              <CardHeader title={t("leave.settings.add")} />
              <div className="p-4 sm:p-5">
                <TypeForm slug={slug} t={t} />
              </div>
            </Card>
          )}
          <Card>
            <CardHeader title={t("leave.settings.year")} description={t("leave.settings.yearHint")} />
            {edit ? (
              <ActionForm action={saveLeaveSettingsAction} successMessage={t("common.saved")} className="space-y-3 p-4 sm:p-5">
                <input type="hidden" name="slug" value={slug} />
                <SelectField name="leaveYearStartMonth" label={t("leave.settings.yearStart")} hint={t("leave.settings.yearWarning")} required options={months} defaultValue={String(settings.leaveYearStartMonth)} />
                <SubmitButton variant="secondary">{t("leave.settings.saveYear")}</SubmitButton>
              </ActionForm>
            ) : (
              <p className="p-4 text-sm text-ink sm:p-5">
                {t("leave.settings.yearStart")}: {months[settings.leaveYearStartMonth - 1].label}
              </p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function TypeSummary({ x, t }: { x: LeaveType; t: TFn }) {
  return (
    <div className="min-w-0">
      <p className="font-medium break-words text-ink">{x.name}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
        <Badge>{t(x.is_paid ? "leave.paid" : "leave.unpaid")}</Badge>
        <span>{x.allowance_days === null ? t("leave.balance.noLimit") : t("leave.settings.perYear", { days: dayCount(t, x.allowance_days) })}</span>
        {x.reason_required && <span>{t("leave.settings.reasonRequired")}</span>}
      </p>
    </div>
  );
}

function TypeForm({ slug, x, t }: { slug: string; x?: LeaveType; t: TFn }) {
  return (
    <ActionForm action={saveLeaveTypeAction} resetOnSuccess={!x} successMessage={t("common.saved")} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      {x && <input type="hidden" name="id" value={x.id} />}
      <TextField name="name" label={t("leave.settings.name")} required maxLength={80} defaultValue={x?.name} />
      <TextField type="number" inputMode="decimal" min={0} max={366} step={0.5} name="allowanceDays" label={t("leave.settings.allowance")} hint={t("leave.settings.allowanceHint")} defaultValue={x?.allowance_days ?? ""} />
      <CheckboxField name="isPaid" label={t("leave.settings.isPaid")} hint={t("leave.settings.isPaidHint")} defaultChecked={x ? x.is_paid : true} />
      <CheckboxField name="reasonRequired" label={t("leave.settings.reasonRequired")} defaultChecked={x?.reason_required} />
      <SubmitButton>{x ? t("common.save") : t("common.add")}</SubmitButton>
    </ActionForm>
  );
}
