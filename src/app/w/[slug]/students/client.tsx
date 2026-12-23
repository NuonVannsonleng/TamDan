"use client";
import { useState } from "react";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useT } from "@/components/i18n";
import { Alert } from "@/components/ui";
import { createStudentAction, enrollAction, updateStudentAction, addGuardianAction } from "./actions";

export interface StudentFormValues {
  personId?: string;
  studentNumber: string;
  displayName: string;
  localName: string | null;
  latinName: string | null;
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  campusId: string;
  enrollmentDate: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
}

/** Add or edit a student. Birth date and emergency contacts appear only for students.sensitive. */
export function StudentForm({
  slug,
  campuses,
  canSensitive,
  initial,
  today,
}: {
  slug: string;
  campuses: { id: string; name: string }[];
  canSensitive: boolean;
  initial?: StudentFormValues;
  today: string;
}) {
  const t = useT();
  const editing = !!initial?.personId;
  const hasSensitive = !!(initial?.birthDate || initial?.emergencyContactName || initial?.emergencyContactPhone);
  return (
    <ActionForm
      action={editing ? updateStudentAction : createStudentAction}
      redirectTo={(d) => `/w/${slug}/students/${(d as { personId: string }).personId}`}
      className="space-y-6"
    >
      <input type="hidden" name="slug" value={slug} />
      {editing && <input type="hidden" name="personId" value={initial!.personId} />}
      <fieldset className="space-y-4">
        <legend className="mb-2 text-base font-semibold text-ink">{t("people.students.form.identity")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="studentNumber" label={t("people.field.studentNumber")} hint={t("people.students.form.studentNumberHint")} required defaultValue={initial?.studentNumber} autoComplete="off" />
          <TextField name="displayName" label={t("people.field.displayName")} hint={t("people.students.form.displayNameHint")} required defaultValue={initial?.displayName} autoComplete="off" />
          <TextField name="localName" label={t("people.field.localName")} hint={t("people.students.form.localNameHint")} defaultValue={initial?.localName ?? ""} lang="km" autoComplete="off" />
          <TextField name="latinName" label={t("people.field.latinName")} defaultValue={initial?.latinName ?? ""} autoComplete="off" />
        </div>
      </fieldset>
      <fieldset className="space-y-4">
        <legend className="mb-2 text-base font-semibold text-ink">{t("people.students.form.enrollment")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            name="campusId"
            label={t("people.field.campus")}
            required
            defaultValue={initial?.campusId ?? campuses[0]?.id}
            options={campuses.map((c) => ({ value: c.id, label: c.name }))}
          />
          <TextField name="enrollmentDate" type="date" label={t("people.field.enrollmentDate")} hint={t("people.students.form.enrollmentDateHint")} defaultValue={initial?.enrollmentDate ?? today} />
        </div>
      </fieldset>
      <fieldset className="space-y-4">
        <legend className="mb-2 text-base font-semibold text-ink">{t("people.students.form.contact")}</legend>
        <p className="text-sm text-ink-muted">{t("people.students.form.contactHint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="email" type="email" label={t("people.field.email")} defaultValue={initial?.email ?? ""} autoComplete="off" />
          <TextField name="phone" type="tel" label={t("people.field.phone")} defaultValue={initial?.phone ?? ""} autoComplete="off" />
        </div>
      </fieldset>
      {canSensitive && (
        <details className="rounded-lg border border-line bg-surface p-4" open={hasSensitive}>
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink">{t("people.students.form.sensitive")}</summary>
          <p className="mb-4 text-sm text-ink-muted">{t("people.students.form.sensitiveHint")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="birthDate" type="date" label={t("people.field.birthDate")} defaultValue={initial?.birthDate ?? ""} />
            <div className="hidden sm:block" />
            <TextField name="emergencyContactName" label={t("people.field.emergencyContactName")} defaultValue={initial?.emergencyContactName ?? ""} autoComplete="off" />
            <TextField name="emergencyContactPhone" type="tel" label={t("people.field.emergencyContactPhone")} defaultValue={initial?.emergencyContactPhone ?? ""} autoComplete="off" />
          </div>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        <SubmitButton>{editing ? t("common.save") : t("people.students.add")}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** Enroll in a section from a date; shows capacity / duplicate conflicts and timetable-clash warnings. */
export function EnrollForm({ slug, personId, sections, today }: { slug: string; personId: string; sections: { id: string; label: string }[]; today: string }) {
  const t = useT();
  const [warnings, setWarnings] = useState<string[] | null>(null);
  return (
    <ActionForm
      action={enrollAction}
      successMessage={t("people.enrollment.enrolled")}
      onSuccess={(d) => setWarnings((d as { warnings: string[] }).warnings)}
      resetOnSuccess
      className="space-y-3"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="personId" value={personId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField name="sectionId" label={t("people.enrollment.section")} required placeholder={t("people.enrollment.chooseSection")} options={sections.map((s) => ({ value: s.id, label: s.label }))} />
        <TextField name="startDate" type="date" label={t("people.enrollment.startDate")} required defaultValue={today} />
      </div>
      {warnings && warnings.length > 0 && (
        <Alert tone="warning" title={t("people.enrollment.clashTitle")}>
          {t("people.enrollment.clashBody", { sections: warnings.join(", ") })}
        </Alert>
      )}
      <SubmitButton size="sm">{t("people.enrollment.enroll")}</SubmitButton>
    </ActionForm>
  );
}

/** Record a verified guardian relationship with per-link visibility. */
export function GuardianLinkForm({
  slug,
  studentPersonId,
  candidates,
  isAdult,
  ageKnown,
}: {
  slug: string;
  studentPersonId: string;
  candidates: { id: string; label: string }[];
  isAdult: boolean;
  ageKnown: boolean;
}) {
  const t = useT();
  const [existing, setExisting] = useState("");
  return (
    <ActionForm action={addGuardianAction} successMessage={t("people.guardians.added")} resetOnSuccess className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="studentPersonId" value={studentPersonId} />
      {candidates.length > 0 && (
        <SelectField
          name="guardianPersonId"
          label={t("people.guardians.existingPerson")}
          hint={t("people.guardians.existingPersonHint")}
          value={existing}
          onChange={(e) => setExisting(e.target.value)}
          placeholder={t("people.guardians.newPerson")}
          options={candidates.map((c) => ({ value: c.id, label: c.label }))}
        />
      )}
      {!existing && (
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField name="name" label={t("people.guardians.name")} required autoComplete="off" />
          <TextField name="email" type="email" label={t("people.field.email")} hint={t("people.guardians.emailHint")} autoComplete="off" />
          <TextField name="phone" type="tel" label={t("people.field.phone")} autoComplete="off" />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="relationship"
          label={t("people.guardians.relationship")}
          required
          defaultValue="guardian"
          options={["mother", "father", "guardian", "grandparent", "sibling", "other"].map((r) => ({ value: r, label: t(`people.guardians.rel.${r}`) }))}
        />
        <TextField name="expiresAt" type="date" label={t("people.guardians.expiresAt")} hint={t("people.guardians.expiresHint")} />
      </div>
      <fieldset className="space-y-2 rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-semibold text-ink">{t("people.guardians.mayView")}</legend>
        <CheckboxField name="canViewAttendance" label={t("people.guardians.viewAttendance")} defaultChecked />
        <CheckboxField name="canViewSchedule" label={t("people.guardians.viewSchedule")} defaultChecked />
        <CheckboxField name="canViewAnnouncements" label={t("people.guardians.viewAnnouncements")} defaultChecked />
        <CheckboxField name="canViewResults" label={t("people.guardians.viewResults")} defaultChecked />
        <CheckboxField name="canViewFees" label={t("people.guardians.viewFees")} defaultChecked />
      </fieldset>
      <div className={isAdult ? "rounded-lg border border-warn/30 bg-warn-50 p-4" : "rounded-lg border border-line p-4"}>
        {isAdult && <p className="mb-2 text-sm font-medium text-warn">{t("people.guardians.adultWarning")}</p>}
        {!ageKnown && <p className="mb-2 text-sm text-ink-muted">{t("people.guardians.ageUnknown")}</p>}
        <CheckboxField name="studentAuthorized" label={t("people.guardians.studentAuthorized")} hint={t("people.guardians.studentAuthorizedHint")} />
      </div>
      <p className="text-sm text-ink-muted">{t("people.guardians.verifyNote")}</p>
      <SubmitButton>{t("people.guardians.add")}</SubmitButton>
    </ActionForm>
  );
}

/** Reason + date form used for withdraw / graduate. */
export function ReasonFields({ dateLabel, today }: { dateLabel: string; today: string }) {
  const t = useT();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField name="effectiveDate" type="date" label={dateLabel} defaultValue={today} />
      <TextareaField name="reason" label={t("people.common.reason")} rows={2} />
    </div>
  );
}
