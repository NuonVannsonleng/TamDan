"use client";
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useT } from "@/components/i18n";
import { Alert } from "@/components/ui";
import { ItemRows, ScheduleRows, type ItemRow, type ShareRow } from "../invoices/fields";
import { savePlanAction } from "./actions";

type Opt = { value: string; label: string };
export interface PlanFormValues {
  name: string;
  currency: string;
  periodId: string;
  programId: string;
  description: string;
  items: ItemRow[];
  installments: ShareRow[];
}

export function PlanForm({
  slug,
  planId,
  version,
  locked,
  initial,
  periods,
  programs,
}: {
  slug: string;
  planId?: string;
  version?: number;
  /** Already billed: only the name, description, period and programme can change. */
  locked?: boolean;
  initial: PlanFormValues;
  periods: Opt[];
  programs: Opt[];
}) {
  const t = useT();
  const [currency, setCurrency] = useState(initial.currency);
  return (
    <ActionForm
      action={savePlanAction}
      className="space-y-6"
      successMessage={planId ? t("common.saved") : undefined}
      redirectTo={planId ? undefined : (d) => `/w/${slug}/finance/plans/${(d as { id: string }).id}`}
    >
      <input type="hidden" name="slug" value={slug} />
      {planId && <input type="hidden" name="planId" value={planId} />}
      {version !== undefined && <input type="hidden" name="version" value={version} />}
      {locked && (
        <>
          <input type="hidden" name="detailsOnly" value="1" />
          <Alert tone="info">{t("fees.plan.lockedNotice")}</Alert>
        </>
      )}
      <div className={locked ? "" : "grid gap-4 sm:grid-cols-[1fr_10rem]"}>
        <TextField name="name" label={t("fees.plan.name")} hint={t("fees.plan.nameHint")} required maxLength={120} defaultValue={initial.name} />
        {!locked && <TextField name="currency" label={t("fees.currency")} hint={t("fees.currencyHint")} required maxLength={3} autoCapitalize="characters" value={currency} onChange={(e) => setCurrency(e.target.value)} />}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField name="periodId" label={t("fees.plan.period")} options={periods} placeholder={t("common.none")} defaultValue={initial.periodId} />
        <SelectField name="programId" label={t("fees.plan.program")} options={programs} placeholder={t("common.none")} defaultValue={initial.programId} />
      </div>
      <TextareaField name="description" label={t("fees.plan.description")} hint={t("fees.plan.descriptionHint")} maxLength={1000} rows={2} defaultValue={initial.description} />
      {!locked && (
        <>
          <ItemRows initial={initial.items} currency={currency} />
          <ScheduleRows initial={initial.installments} />
        </>
      )}
      <SubmitButton>{planId ? t("common.save") : t("fees.plan.create")}</SubmitButton>
    </ActionForm>
  );
}
