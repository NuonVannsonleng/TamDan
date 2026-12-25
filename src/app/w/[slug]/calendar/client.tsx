"use client";
import { useMemo, useState } from "react";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField, useFormState } from "@/components/form";
import { useT, useLocale } from "@/components/i18n";
import { intlLocale } from "@/lib/i18n";
import { addDays, daysBetween, isIsoDate } from "@/lib/dates";
import type { ActionResult } from "@/server/errors";
import { fmtDate } from "../classes/labels";
import { addHolidayAction, createCourseAction, createProgramAction, createRoomAction, createPeriodAction } from "./actions";

type Opt = { value: string; label: string };

/** Shows the server's "choose at least one working day" error (checkbox groups have no field shell). */
export function WorkingDaysError() {
  const { fields } = useFormState();
  return fields.workingDays ? (
    <p role="alert" className="mb-2 text-sm text-danger">
      {fields.workingDays}
    </p>
  ) : null;
}

/** Same even split as the server (createPeriod), shown before saving. */
function splitPreview(start: string, end: string, n: number) {
  if (!isIsoDate(start) || !isIsoDate(end) || end < start || n < 2) return [];
  const total = daysBetween(start, end) + 1;
  return Array.from({ length: n }, (_, i) => ({
    s: addDays(start, Math.floor((total * i) / n)),
    e: i === n - 1 ? end : addDays(start, Math.floor((total * (i + 1)) / n) - 1),
  }));
}

export interface PeriodDefaults {
  name: string;
  kind: string;
  startDate: string;
  endDate: string;
  split: boolean;
  termCount: number;
  subKind: "term" | "semester";
}

export function PeriodForm({
  slug,
  defaults,
  kindOptions,
  parentOptions,
  subLabels,
  action = createPeriodAction,
  submitLabel,
  redirectTo,
  workingDays,
  resetOnSuccess,
}: {
  slug: string;
  defaults: PeriodDefaults;
  kindOptions: Opt[];
  parentOptions?: Opt[];
  /** Display word per sub-period kind (respects renamed labels). */
  subLabels: { term: string; semester: string };
  action?: (fd: FormData) => Promise<ActionResult<unknown>>;
  submitLabel?: string;
  redirectTo?: string;
  workingDays?: number[];
  resetOnSuccess?: boolean;
}) {
  const t = useT();
  const locale = intlLocale(useLocale());
  const [kind, setKind] = useState(defaults.kind);
  const [parent, setParent] = useState("");
  const [start, setStart] = useState(defaults.startDate);
  const [end, setEnd] = useState(defaults.endDate);
  const [split, setSplit] = useState(defaults.split);
  const [n, setN] = useState(defaults.termCount);
  const [subKind, setSubKind] = useState<"term" | "semester">(defaults.subKind);
  const canSplit = !parent && (kind === "year" || kind === "intake");
  const preview = useMemo(() => (canSplit && split ? splitPreview(start, end, n) : []), [canSplit, split, start, end, n]);

  return (
    <ActionForm action={action} redirectTo={redirectTo} resetOnSuccess={resetOnSuccess} successMessage={redirectTo ? undefined : t("academics.periods.created")} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="subLabel" value={subLabels[subKind]} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField name="kind" label={t("academics.periods.kind")} required value={kind} onChange={(e) => setKind(e.target.value)} options={kindOptions} />
        <TextField name="name" label={t("setup.periodName")} required defaultValue={defaults.name} maxLength={80} />
        {parentOptions && parentOptions.length > 0 && (
          <SelectField
            name="parentId"
            label={t("academics.periods.parent")}
            value={parent}
            onChange={(e) => setParent(e.target.value)}
            options={parentOptions}
            placeholder={t("academics.periods.noParent")}
            hint={t("academics.periods.parentHint")}
          />
        )}
        <TextField name="startDate" type="date" label={t("setup.periodStart")} required value={start} onChange={(e) => setStart(e.target.value)} />
        <TextField name="endDate" type="date" label={t("setup.periodEnd")} required value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      {canSplit && (
        <div className="rounded-lg border border-line bg-surface p-3 sm:p-4">
          <CheckboxField name="split" label={t("academics.periods.split")} hint={t("academics.periods.splitHint")} checked={split} onChange={(e) => setSplit(e.target.checked)} />
          {split && (
            <>
              <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
                <TextField name="termCount" type="number" min={2} max={6} label={t("setup.termCount")} value={n} onChange={(e) => setN(Number(e.target.value))} inputMode="numeric" />
                <SelectField
                  name="subKind"
                  label={t("academics.periods.subKind")}
                  value={subKind}
                  onChange={(e) => setSubKind(e.target.value as "term" | "semester")}
                  options={[
                    { value: "term", label: subLabels.term },
                    { value: "semester", label: subLabels.semester },
                  ]}
                />
              </div>
              {preview.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm" aria-live="polite" aria-label={t("academics.periods.preview")}>
                  {preview.map((p, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2">
                      <span className="font-medium">
                        {subLabels[subKind]} {i + 1}
                      </span>
                      {/* Browsers and the server can abbreviate Khmer months differently. */}
                      <span className="text-ink-muted" suppressHydrationWarning>
                        {fmtDate(p.s, locale)} – {fmtDate(p.e, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {workingDays && (
        <fieldset>
          <input type="hidden" name="workingDays.present" value="1" />
          <legend className="mb-1 text-sm font-medium">{t("setup.workingDays")}</legend>
          <p className="mb-2 text-xs text-ink-muted">{t("academics.periods.workingDaysHint")}</p>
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
      )}
      <SubmitButton>{submitLabel ?? t("academics.periods.create")}</SubmitButton>
    </ActionForm>
  );
}

export function ProgramForm({ slug, kind, label }: { slug: string; kind: string; label: string }) {
  const t = useT();
  return (
    <ActionForm action={createProgramAction} resetOnSuccess successMessage={t("academics.programs.created", { program: label })} className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="kind" value={kind} />
      <TextField name="name" label={t("common.name")} required maxLength={80} />
      <TextField name="code" label={t("academics.form.courseCode")} maxLength={20} />
      <SubmitButton>{t("academics.programs.add", { program: label })}</SubmitButton>
    </ActionForm>
  );
}

export function CourseForm({ slug, programs, label, programLabel, usesCredits }: { slug: string; programs: Opt[]; label: string; programLabel: string; usesCredits: boolean }) {
  const t = useT();
  return (
    <ActionForm action={createCourseAction} resetOnSuccess successMessage={t("academics.courses.created", { course: label })} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextField name="code" label={t("academics.form.courseCode")} maxLength={20} placeholder="ENG101" />
        <TextField name="name" label={t("common.name")} required maxLength={120} />
        {usesCredits && <TextField name="credits" type="number" min={0} max={60} step="0.5" inputMode="decimal" label={t("academics.form.credits")} />}
        {programs.length > 0 && <SelectField name="programId" label={programLabel} options={programs} placeholder={t("common.none")} />}
      </div>
      <SubmitButton>{t("academics.courses.add", { course: label })}</SubmitButton>
    </ActionForm>
  );
}

export function RoomForm({ slug, campuses }: { slug: string; campuses: Opt[] }) {
  const t = useT();
  return (
    <ActionForm action={createRoomAction} resetOnSuccess successMessage={t("academics.rooms.created")} className="grid gap-3 sm:grid-cols-[1fr_2fr_1fr_auto] sm:items-end">
      <input type="hidden" name="slug" value={slug} />
      {campuses.length > 1 ? <SelectField name="campusId" label={t("label.campus")} required options={campuses} /> : <input type="hidden" name="campusId" value={campuses[0]?.value ?? ""} />}
      <TextField name="name" label={t("academics.rooms.name")} required maxLength={60} placeholder={t("academics.rooms.namePlaceholder")} className={campuses.length > 1 ? "" : "sm:col-span-2"} />
      <TextField name="capacity" type="number" min={1} inputMode="numeric" label={t("academics.form.capacity")} />
      <SubmitButton>{t("academics.rooms.add")}</SubmitButton>
    </ActionForm>
  );
}

export function HolidayForm({ slug, campuses, wholeAllowed, today }: { slug: string; campuses: Opt[]; wholeAllowed: boolean; today: string }) {
  const t = useT();
  const options = [...(wholeAllowed ? [{ value: "", label: t("common.wholeInstitution") }] : []), ...campuses];
  return (
    <ActionForm
      action={addHolidayAction}
      resetOnSuccess
      onSuccess={() => undefined}
      successMessage={t("academics.holidays.added")}
      confirm={t("academics.holidays.confirm")}
      className="grid gap-3 sm:grid-cols-[1fr_2fr_1fr_auto] sm:items-end"
    >
      <input type="hidden" name="slug" value={slug} />
      <TextField name="date" type="date" label={t("common.date")} required defaultValue={today} />
      <TextField name="name" label={t("common.name")} required maxLength={80} placeholder={t("academics.holidays.namePlaceholder")} />
      {options.length > 1 ? <SelectField name="campusId" label={t("label.campus")} options={options} /> : <input type="hidden" name="campusId" value={options[0]?.value ?? ""} />}
      <SubmitButton>{t("academics.holidays.add")}</SubmitButton>
    </ActionForm>
  );
}
