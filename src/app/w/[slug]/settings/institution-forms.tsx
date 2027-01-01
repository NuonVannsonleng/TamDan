"use client";
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField, CheckboxField, inputClass } from "@/components/form";
import { useT } from "@/components/i18n";
import { LABEL_KEYS, LIST_KEYS, MODULES, MODULE_REQUIRES, planIncludes, type InstitutionType } from "@/lib/templates";
import { ModulePresets } from "./module-presets";
import { updateSettingsAction, addCampusAction, renameCampusAction } from "./actions";

export function GeneralSettingsForm({ slug, inst, verified }: { slug: string; verified: boolean; inst: { name: string; timezone: string; language: string; country: string; currency: string } }) {
  const t = useT();
  return (
    <ActionForm action={updateSettingsAction} successMessage={t("settings.savedSettings")} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="name" label={t("create.name")} hint={verified ? t("verification.renameHint") : undefined} required defaultValue={inst.name} />
        <TextField name="country" label={t("create.country")} required defaultValue={inst.country} />
        <TextField name="timezone" label={t("create.timezone")} required defaultValue={inst.timezone} hint="e.g. Asia/Phnom_Penh" />
        <SelectField
          name="language"
          label={t("create.language")}
          required
          defaultValue={inst.language}
          options={[
            { value: "en", label: "English" },
            { value: "km", label: "ខ្មែរ (Khmer)" },
          ]}
        />
        <TextField name="currency" label={t("create.currency")} required defaultValue={inst.currency} maxLength={3} />
      </div>
      <SubmitButton>{t("common.save")}</SubmitButton>
    </ActionForm>
  );
}

export function BrandingForm({ slug, accent, logoUrl }: { slug: string; accent: string | null; logoUrl: string | null }) {
  const t = useT();
  const [logo, setLogo] = useState(logoUrl ?? "");
  const [err, setErr] = useState<string | null>(null);
  return (
    <ActionForm action={updateSettingsAction} successMessage={t("settings.savedSettings")} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="logoUrl" value={logo} />
      <div>
        <label htmlFor="logo-file" className="mb-1 block text-sm font-medium">
          {t("settings.logo")}
        </label>
        <div className="flex items-center gap-3">
          {logo && <img src={logo} alt="" className="h-12 w-12 rounded-md border border-line object-cover" />}
          <input
            id="logo-file"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-describedby="logo-hint"
            className="text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0];
              setErr(null);
              if (!f) return;
              if (f.size > 200 * 1024) {
                setErr(t("settings.logoHint"));
                return;
              }
              const r = new FileReader();
              r.onload = () => setLogo(String(r.result));
              r.readAsDataURL(f);
            }}
          />
          {logo && (
            <button type="button" className="text-sm text-brand-700 underline" onClick={() => setLogo("")}>
              {t("common.remove")}
            </button>
          )}
        </div>
        <p id="logo-hint" className={err ? "mt-1 text-sm text-danger" : "mt-1 text-xs text-ink-muted"}>
          {err ?? t("settings.logoHint")}
        </p>
      </div>
      <TextField name="accentColor" label={t("settings.accent")} hint={t("settings.accentHint")} defaultValue={accent ?? ""} placeholder="#0a6ea8" />
      <SubmitButton>{t("common.save")}</SubmitButton>
    </ActionForm>
  );
}

export function LabelsModulesForm({
  slug,
  labels,
  defaults,
  modules,
  planModules = null,
  workingDays,
  submitLabel,
  redirectTo,
  type,
}: {
  slug: string;
  type: InstitutionType;
  labels: Record<string, string>;
  defaults: Record<string, string>;
  modules: Record<string, boolean>;
  /** Modules in the TamDan plan; null = all. A module outside it can be turned off, not on. */
  planModules?: string[] | null;
  workingDays?: number[];
  submitLabel?: string;
  redirectTo?: string;
}) {
  const t = useT();
  return (
    <ActionForm action={updateSettingsAction} successMessage={redirectTo ? undefined : t("settings.savedSettings")} redirectTo={redirectTo} className="space-y-6">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="labels.present" value="1" />
      <input type="hidden" name="modules.present" value="1" />
      <fieldset>
        <legend className="font-semibold">{t("setup.labelsTitle")}</legend>
        <p className="mb-3 text-sm text-ink-muted">{t("setup.labelsHint")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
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
            <CheckboxField
              key={m}
              name={`module.${m}`}
              label={t(`module.${m}`)}
              defaultChecked={modules[m] !== false}
              disabled={!planIncludes(planModules, m) && modules[m] === false}
              hint={
                !planIncludes(planModules, m)
                  ? t("plan.notIncluded")
                  :
                (MODULE_REQUIRES[m] ?? []).some((d) => modules[d] === false)
                  ? t("error.moduleNeeds", { deps: (MODULE_REQUIRES[m] ?? []).filter((d) => modules[d] === false).map((d) => t(`module.${d}`)).join(", ") })
                  : undefined
              }
            />
          ))}
        </div>
      </fieldset>
      {workingDays && (
        <fieldset>
          <input type="hidden" name="workingDays.present" value="1" />
          <legend className="mb-2 font-semibold">{t("setup.workingDays")}</legend>
          <div className="flex flex-wrap gap-3">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <label key={d} className="flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                <input type="checkbox" name="workingDays" value={d} defaultChecked={workingDays.includes(d)} className="h-5 w-5 accent-brand-700" />
                {t(`weekday.short${d}`)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <SubmitButton>{submitLabel ?? t("common.save")}</SubmitButton>
    </ActionForm>
  );
}

export function CampusRow({ slug, id, name }: { slug: string; id: string; name: string }) {
  const t = useT();
  return (
    <ActionForm action={renameCampusAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={id} />
      <label className="sr-only" htmlFor={`campus-${id}`}>
        {t("settings.campusName")}
      </label>
      <input id={`campus-${id}`} name="name" defaultValue={name} className={inputClass + " max-w-xs"} />
      <SubmitButton variant="secondary" size="sm">
        {t("common.save")}
      </SubmitButton>
    </ActionForm>
  );
}

export function AddCampusForm({ slug }: { slug: string }) {
  const t = useT();
  return (
    <ActionForm action={addCampusAction} resetOnSuccess className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="slug" value={slug} />
      <TextField name="name" label={t("settings.campusName")} required className="max-w-xs flex-1" />
      <SubmitButton size="md">{t("settings.addCampus")}</SubmitButton>
    </ActionForm>
  );
}
