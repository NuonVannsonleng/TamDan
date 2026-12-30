"use client";
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { Card } from "@/components/ui";
import { PLAN_MODULE_GROUPS } from "@/lib/templates";
import type { PlanRow } from "@/server/services/subscriptions";
import { savePlanAction } from "../../actions";

const check = "flex min-h-10 items-center gap-2 text-sm";
const box = "h-5 w-5 shrink-0 accent-brand-700";

/** `custom` starts a plan that only one institution can see. */
export function PlanForm({
  plan: p,
  custom,
}: {
  plan: (PlanRow & { priceMonth: string; priceYear: string }) | null;
  custom: { institutionId: string; code: string; students: number | null; campuses: number | null } | null;
}) {
  const t = useT();
  const [all, setAll] = useState(p ? p.modules === null : !!custom);
  return (
    <Card className="max-w-3xl">
      <ActionForm action={savePlanAction} redirectTo="/platform/plans" className="space-y-6 p-4 sm:p-5">
        <input type="hidden" name="id" value={p?.id ?? ""} />
        <input type="hidden" name="institutionId" value={custom?.institutionId ?? ""} />
        <input type="hidden" name="version" value={p?.version ?? 0} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="nameEn" label={t("platform.plan.nameEn")} required defaultValue={p?.name_en ?? (custom ? "Custom" : undefined)} maxLength={60} />
          <TextField name="nameKm" label={t("platform.plan.nameKm")} defaultValue={p?.name_km ?? (custom ? "តាមតម្រូវការ" : undefined)} maxLength={60} lang="km" />
          <TextField name="code" label={t("platform.plan.code")} hint={t("platform.plan.codeHint")} required defaultValue={p?.code ?? custom?.code} maxLength={40} />
          <SelectField
            name="status"
            label={t("common.status")}
            hint={t("platform.plan.statusHint")}
            required
            defaultValue={p?.status ?? (custom ? "offered" : "draft")}
            options={["draft", "offered", "retired"].map((s) => ({ value: s, label: t(`platform.plan.status.${s}`) }))}
          />
        </div>
        <fieldset>
          <legend className="mb-3 font-semibold">{t("platform.plan.prices")}</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField name="currency" label={t("create.currency")} required defaultValue={p?.currency ?? "USD"} maxLength={3} />
            <TextField name="priceMonth" label={t("platform.plan.priceMonth")} required inputMode="decimal" defaultValue={p?.priceMonth} />
            <TextField name="priceYear" label={t("platform.plan.priceYear")} required inputMode="decimal" defaultValue={p?.priceYear} />
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 font-semibold">{t("platform.plan.limits")}</legend>
          <p className="mb-3 text-sm text-ink-muted">{t("platform.plan.limitsHint")}</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField name="studentLimit" label={t("subscription.activeStudents")} inputMode="numeric" defaultValue={p?.student_limit ?? custom?.students ?? ""} />
            <TextField name="campusLimit" label={t("subscription.campuses")} inputMode="numeric" defaultValue={p?.campus_limit ?? custom?.campuses ?? ""} />
            <TextField name="sort" label={t("platform.plan.order")} required inputMode="numeric" defaultValue={p?.sort ?? 10} />
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 font-semibold">{t("setup.modulesTitle")}</legend>
          <p className="mb-2 text-sm text-ink-muted">{t("platform.plan.modulesHint")}</p>
          <label className={check}>
            <input type="checkbox" name="allModules" checked={all} onChange={(e) => setAll(e.target.checked)} className={box} />
            {t("platform.plan.allModules")}
          </label>
          {!all &&
            PLAN_MODULE_GROUPS.map((g) => (
              <div key={g.key} className="mt-3">
                <p className="text-sm font-medium">{t(`subscription.group.${g.key}`)}</p>
                <div className="grid sm:grid-cols-2">
                  {g.modules.map((m) => (
                    <label key={m} className={check}>
                      <input type="checkbox" name="modules" value={m} defaultChecked={p?.modules?.includes(m) ?? false} className={box} />
                      {t(`module.${m}`)}
                    </label>
                  ))}
                </div>
              </div>
            ))}
        </fieldset>
        <SubmitButton>{t("common.save")}</SubmitButton>
      </ActionForm>
    </Card>
  );
}
