"use client";
// Create a class / course section with its meeting time and educator (setup step 4 and "New class").
// Everything is saved in one transaction on the server.
import { useState } from "react";
import { CalendarCheck2 } from "lucide-react";
import { ActionForm, SelectField, SubmitButton, TextField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { cx } from "@/components/ui";
import { createSectionAction } from "./actions";
import { ClashPanel, useClashAction } from "./clash";

export interface SectionFormProps {
  slug: string;
  mode: "setup" | "new";
  labels: { section: string; course: string; program: string; educator: string; period: string; room: string };
  kindOptions: { value: string; label: string }[];
  defaultKind: string;
  campuses: { id: string; name: string }[];
  periods: { value: string; label: string }[];
  defaultPeriodId: string;
  programs: { id: string; name: string }[];
  courses: { id: string; name: string; code: string | null }[];
  rooms: { id: string; name: string; campus_id: string }[];
  educators: { person_id: string; name: string; job_title: string }[];
  workingDays: number[];
  defaultWeekdays: number[];
  defaultTimes: { start: string; end: string };
  usesCredits: boolean;
  canCreateEmployee: boolean;
  namePlaceholder: string;
  coursePlaceholder: string;
}

export function WeekdayPicker({ value, onChange, workingDays, legend }: { value: number[]; onChange: (v: number[]) => void; workingDays: number[]; legend: string }) {
  const t = useT();
  const { fields } = useFormState();
  const err = fields.weekdays;
  const toggle = (d: number) => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort());
  const allWorking = workingDays.length > 0 && workingDays.every((d) => value.includes(d)) && value.length === workingDays.length;
  return (
    <fieldset aria-describedby={err ? "weekdays-error" : undefined}>
      <legend className="mb-1 text-sm font-medium text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <label
            key={d}
            className={cx(
              "flex min-h-11 min-w-14 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 text-sm",
              value.includes(d) ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white",
            )}
          >
            <input type="checkbox" name="weekdays" value={d} checked={value.includes(d)} onChange={() => toggle(d)} className="h-4 w-4 accent-brand-700" />
            <span aria-hidden>{t(`weekday.short${d}`)}</span>
            <span className="sr-only">{t(`weekday.${d}`)}</span>
          </label>
        ))}
      </div>
      {workingDays.length > 0 && (
        <button
          type="button"
          onClick={() => onChange(allWorking ? [] : [...workingDays].sort())}
          aria-pressed={allWorking}
          className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-brand-700 underline-offset-2 hover:underline"
        >
          <CalendarCheck2 aria-hidden className="h-4 w-4" />
          {allWorking ? t("academics.form.clearDays") : t("academics.form.everyWorkingDay")}
        </button>
      )}
      {err && (
        <p id="weekdays-error" className="mt-1 text-sm text-danger">
          {err}
        </p>
      )}
    </fieldset>
  );
}

export function SectionForm(p: SectionFormProps) {
  const t = useT();
  const { action, clashes } = useClashAction(createSectionAction);
  const [kind, setKind] = useState(p.defaultKind);
  const [campus, setCampus] = useState(p.campuses[0]?.id ?? "");
  const [courseSel, setCourseSel] = useState(p.courses.length ? "" : "__new");
  const [programSel, setProgramSel] = useState("");
  const [weekdays, setWeekdays] = useState<number[]>(p.defaultWeekdays);
  const [teacherMode, setTeacherMode] = useState<"existing" | "new" | "none">(p.educators.length ? "existing" : p.canCreateEmployee ? "new" : "none");
  const isHomeroom = kind === "homeroom";
  const rooms = p.rooms.filter((r) => r.campus_id === campus);
  const setupMode = p.mode === "setup";

  return (
    <ActionForm action={action} redirectTo={(d) => (setupMode ? `/w/${p.slug}/setup?step=5` : `/w/${p.slug}/classes/${(d as { id: string }).id}`)} className="space-y-6">
      <input type="hidden" name="slug" value={p.slug} />
      <input type="hidden" name="force" defaultValue="" />
      {setupMode && <input type="hidden" name="setup" value="1" />}
      <input type="hidden" name="courseMode" value={courseSel === "__new" ? "new" : "existing"} />
      <input type="hidden" name="programMode" value={programSel === "__new" ? "new" : "existing"} />

      <fieldset className="space-y-4">
        <legend className="text-base font-semibold">{t("academics.form.whatTitle", { section: p.labels.section })}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="name" label={t("academics.form.name")} required placeholder={p.namePlaceholder} hint={t("academics.form.nameHint")} maxLength={100} />
          <SelectField name="kind" label={t("academics.form.kind")} required value={kind} onChange={(e) => setKind(e.target.value)} options={p.kindOptions} hint={t(`academics.kindHint.${kind}`)} />
          {p.campuses.length > 1 ? (
            <SelectField name="campusId" label={t("label.campus")} required value={campus} onChange={(e) => setCampus(e.target.value)} options={p.campuses.map((c) => ({ value: c.id, label: c.name }))} />
          ) : (
            <input type="hidden" name="campusId" value={campus} />
          )}
          <SelectField name="periodId" label={p.labels.period} defaultValue={p.defaultPeriodId} options={p.periods} placeholder={t("academics.form.noPeriod")} />
          <SelectField
            name="programId"
            label={p.labels.program}
            value={programSel}
            onChange={(e) => setProgramSel(e.target.value)}
            options={[...p.programs.map((x) => ({ value: x.id, label: x.name })), { value: "__new", label: t("academics.form.newProgram", { program: p.labels.program }) }]}
            placeholder={t("common.none")}
          />
          {programSel === "__new" && <TextField name="newProgramName" label={t("academics.form.newProgramName", { program: p.labels.program })} required maxLength={80} />}
        </div>
        {!isHomeroom && (
          <div className="rounded-lg border border-line bg-surface p-3 sm:p-4">
            <p className="mb-3 text-sm text-ink-muted">{t("academics.form.courseHint", { course: p.labels.course, section: p.labels.section })}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {p.courses.length > 0 && (
                <SelectField
                  name="courseId"
                  label={p.labels.course}
                  value={courseSel}
                  onChange={(e) => setCourseSel(e.target.value)}
                  options={[...p.courses.map((c) => ({ value: c.id, label: c.code ? `${c.code} · ${c.name}` : c.name })), { value: "__new", label: t("academics.form.newCourse", { course: p.labels.course }) }]}
                  placeholder={t("common.none")}
                />
              )}
              {courseSel === "__new" && (
                <>
                  <TextField name="newCourseName" label={t("academics.form.courseName", { course: p.labels.course })} placeholder={p.coursePlaceholder} maxLength={120} hint={t("academics.form.courseOptional")} />
                  <TextField name="newCourseCode" label={t("academics.form.courseCode")} maxLength={20} placeholder="ENG101" />
                  {p.usesCredits && <TextField name="newCourseCredits" label={t("academics.form.credits")} type="number" min={0} max={60} step="0.5" inputMode="decimal" />}
                </>
              )}
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-base font-semibold">{t("academics.form.whenTitle")}</legend>
        <p className="text-sm text-ink-muted">{setupMode ? t("academics.form.whenHintSetup") : t("academics.form.whenHint")}</p>
        <WeekdayPicker value={weekdays} onChange={setWeekdays} workingDays={p.workingDays} legend={t("academics.form.weekdays")} />
        <div className="grid max-w-md grid-cols-2 gap-4">
          <TextField name="startTime" type="time" label={t("academics.form.startTime")} defaultValue={p.defaultTimes.start} required={setupMode || weekdays.length > 0} />
          <TextField name="endTime" type="time" label={t("academics.form.endTime")} defaultValue={p.defaultTimes.end} required={setupMode || weekdays.length > 0} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-base font-semibold">{t("academics.form.whoTitle", { educator: p.labels.educator })}</legend>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap" role="radiogroup" aria-label={t("academics.form.whoTitle", { educator: p.labels.educator })}>
          {(
            [
              p.educators.length > 0 && ["existing", t("academics.form.teacherExisting")],
              p.canCreateEmployee && ["new", t("academics.form.teacherNew", { educator: p.labels.educator })],
              ["none", t("academics.form.teacherLater")],
            ].filter(Boolean) as [typeof teacherMode, string][]
          ).map(([v, label]) => (
            <label key={v} className={cx("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm", teacherMode === v ? "border-brand-700 bg-brand-50" : "border-line bg-white")}>
              <input type="radio" name="teacherMode" value={v} checked={teacherMode === v} onChange={() => setTeacherMode(v)} className="h-4 w-4 accent-brand-700" />
              {label}
            </label>
          ))}
        </div>
        {teacherMode === "existing" && (
          <SelectField
            name="teacherPersonId"
            label={p.labels.educator}
            required
            className="max-w-md"
            placeholder="—"
            options={p.educators.map((e) => ({ value: e.person_id, label: `${e.name} · ${e.job_title}` }))}
          />
        )}
        {teacherMode === "new" && (
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField name="newTeacherName" label={t("academics.form.teacherName")} required maxLength={160} autoComplete="off" />
            <TextField name="newTeacherNumber" label={t("academics.form.employeeNumber")} required maxLength={40} placeholder="E-001" autoComplete="off" />
            <TextField name="newTeacherEmail" type="email" label={t("common.email")} maxLength={254} hint={t("academics.form.teacherEmailHint")} autoComplete="off" />
          </div>
        )}
        {teacherMode === "none" && <p className="text-sm text-ink-muted">{t("academics.form.teacherLaterHint")}</p>}
      </fieldset>

      <details className="rounded-lg border border-line p-3 sm:p-4">
        <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">{t("academics.form.more")}</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <SelectField
            name="roomId"
            label={p.labels.room}
            options={rooms.map((r) => ({ value: r.id, label: r.name }))}
            placeholder={rooms.length ? t("common.none") : t("academics.form.noRooms")}
          />
          <TextField name="capacity" type="number" min={1} max={5000} inputMode="numeric" label={t("academics.form.capacity")} hint={t("academics.form.capacityHint")} />
          <TextField name="startDate" type="date" label={t("academics.form.startDate")} hint={t("academics.form.datesHint")} />
          <TextField name="endDate" type="date" label={t("academics.form.endDate")} />
        </div>
      </details>

      <ClashPanel clashes={clashes} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton>{setupMode ? t("setup.saveContinue") : t("academics.form.create", { section: p.labels.section })}</SubmitButton>
      </div>
    </ActionForm>
  );
}
