"use client";
// Create or edit an assessment. Max score and weight are read-only once results are in review or
// later (the server enforces this too).
import { useState } from "react";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useT } from "@/components/i18n";
import { createAssessmentAction, updateAssessmentAction } from "./actions";

export const KINDS = ["exam", "test", "quiz", "assignment", "project", "practical", "other"] as const;

export interface AssessmentFormValues {
  id?: string;
  title: string;
  kind: string;
  maxScore: number | "";
  weight: number | "";
  assessmentDate: string;
  periodId: string;
  instructions: string;
  acceptsSubmissions: boolean;
  dueAt: string;
  allowLate: boolean;
}

export function AssessmentForm({
  slug,
  sectionId,
  values,
  periods,
  scoringLocked = false,
  assignmentsEnabled,
  redirectBase,
}: {
  slug: string;
  sectionId: string;
  values?: AssessmentFormValues;
  periods: { id: string; name: string }[];
  scoringLocked?: boolean;
  assignmentsEnabled: boolean;
  redirectBase?: string;
}) {
  const t = useT();
  const editing = !!values?.id;
  const [accepts, setAccepts] = useState(values?.acceptsSubmissions ?? false);
  return (
    <ActionForm
      action={editing ? updateAssessmentAction : createAssessmentAction}
      successMessage={editing ? t("gradebook.assessment.updated") : undefined}
      redirectTo={editing || !redirectBase ? undefined : (d) => `${redirectBase}/${(d as { id: string }).id}`}
      className="grid gap-4 sm:grid-cols-2"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="sectionId" value={sectionId} />
      {editing && <input type="hidden" name="assessmentId" value={values!.id} />}
      <TextField name="title" label={t("gradebook.assessment.titleField")} required maxLength={160} defaultValue={values?.title} className="sm:col-span-2" />
      <SelectField name="kind" label={t("gradebook.assessment.kind")} required defaultValue={values?.kind ?? "test"} options={KINDS.map((k) => ({ value: k, label: t(`gradebook.kind.${k}`) }))} />
      <TextField name="assessmentDate" type="date" label={t("gradebook.assessment.date")} hint={t("gradebook.assessment.dateHint")} defaultValue={values?.assessmentDate} />
      {scoringLocked ? (
        <>
          <input type="hidden" name="maxScore" value={String(values?.maxScore ?? "")} />
          <input type="hidden" name="weight" value={String(values?.weight ?? "")} />
          <p className="text-sm text-ink-muted sm:col-span-2">{t("gradebook.assessment.scoringLocked", { max: String(values?.maxScore ?? ""), weight: String(values?.weight ?? "") })}</p>
        </>
      ) : (
        <>
          <TextField name="maxScore" type="number" inputMode="decimal" min={0.01} step="any" label={t("gradebook.assessment.maxScore")} required defaultValue={values?.maxScore ?? 100} />
          <TextField name="weight" type="number" inputMode="decimal" min={0} step="any" label={t("gradebook.assessment.weight")} hint={t("gradebook.assessment.weightHint")} required defaultValue={values?.weight ?? 1} />
        </>
      )}
      {periods.length > 0 && (
        <SelectField
          name="periodId"
          label={t("gradebook.assessment.period")}
          defaultValue={values?.periodId ?? ""}
          placeholder={t("gradebook.assessment.noPeriod")}
          options={periods.map((p) => ({ value: p.id, label: p.name }))}
        />
      )}
      <TextareaField name="instructions" label={t("gradebook.assessment.instructions")} maxLength={5000} rows={3} defaultValue={values?.instructions} className="sm:col-span-2" />
      {assignmentsEnabled && (
        <div className="space-y-3 rounded-lg border border-line p-3 sm:col-span-2">
          <CheckboxField
            name="acceptsSubmissions"
            label={t("gradebook.assessment.acceptsSubmissions")}
            hint={t("gradebook.assessment.acceptsSubmissionsHint")}
            checked={accepts}
            onChange={(e) => setAccepts(e.currentTarget.checked)}
          />
          {accepts && (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="dueAt" type="datetime-local" label={t("gradebook.assessment.dueAt")} hint={t("gradebook.assessment.dueAtHint")} defaultValue={values?.dueAt} />
              <CheckboxField name="allowLate" label={t("gradebook.assessment.allowLate")} defaultChecked={values?.allowLate ?? true} />
            </div>
          )}
        </div>
      )}
      {!assignmentsEnabled && values?.acceptsSubmissions && (
        // Assignments switched off: keep the existing submission settings unchanged.
        <>
          <input type="hidden" name="acceptsSubmissions" value="on" />
          <input type="hidden" name="dueAt" value={values.dueAt} />
          {values.allowLate && <input type="hidden" name="allowLate" value="on" />}
        </>
      )}
      <div className="sm:col-span-2">
        <SubmitButton>{editing ? t("gradebook.assessment.save") : t("gradebook.assessment.create")}</SubmitButton>
      </div>
    </ActionForm>
  );
}
