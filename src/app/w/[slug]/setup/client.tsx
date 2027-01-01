"use client";
import { ActionForm, CheckboxField, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { LABEL_KEYS, LIST_KEYS, MODULES, type InstitutionType } from "@/lib/templates";
import { WorkingDaysError } from "../calendar/client";
import { ModulePresets } from "../settings/module-presets";
import { saveStructureAction } from "./actions";

/** Step 2: rename labels (display only), turn modules off, choose working days. */
export function StructureForm({
  slug,
  labels,
  defaults,
  modules,
  workingDays,
  type,
}: {
  slug: string;
  type: InstitutionType;
  labels: Record<string, string>;
  defaults: Record<string, string>;
  modules: Record<string, boolean>;
  workingDays: number[];
}) {
  const t = useT();
  return (
    <ActionForm action={saveStructureAction} redirectTo={`/w/${slug}/setup?step=3`} className="space-y-6">
      <input type="hidden" name="slug" value={slug} />
      <fieldset>
        <legend className="font-semibold">{t("setup.labelsTitle")}</legend>
        <p className="mb-3 text-sm text-ink-muted">{t("setup.labelsHint")}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LABEL_KEYS.map((k) => (
            <TextField key={k} name={`label.${k}`} label={t(defaults[k])} defaultValue={labels[k] ?? ""} placeholder={t(defaults[k])} maxLength={40} />
          ))}
          {LIST_KEYS.map((k) => (
            <TextField key={k} name={`label.${k}`} label={t("setup.listName", { name: t(defaults[k]) })} defaultValue={labels[k] ?? ""} placeholder={t(defaults[k])} maxLength={40} />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="font-semibold">{t("setup.modulesTitle")}</legend>
        <p className="mb-3 text-sm text-ink-muted">{t("setup.modulesHint")}</p>
        <ModulePresets type={type} />
        <div className="grid gap-3 sm:grid-cols-2">
          {MODULES.map((m) => (
            <CheckboxField key={m} name={`module.${m}`} label={t(`module.${m}`)} defaultChecked={modules[m] !== false} />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 font-semibold">{t("setup.workingDays")}</legend>
        <WorkingDaysError />
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <label key={d} className="flex min-h-11 items-center gap-2 rounded-lg border border-line bg-card px-3 text-sm">
              <input type="checkbox" name="workingDays" value={d} defaultChecked={workingDays.includes(d)} className="h-5 w-5 accent-brand-700" />
              <span aria-hidden>{t(`weekday.short${d}`)}</span>
              <span className="sr-only">{t(`weekday.${d}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <SubmitButton>{t("setup.saveContinue")}</SubmitButton>
    </ActionForm>
  );
}
