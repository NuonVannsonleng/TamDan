"use client";
// Reviewer decisions and amendments. The server re-checks scope, workflow state and separation
// of duties; these forms only collect input.
import { useId, useState } from "react";
import { SquarePen } from "lucide-react";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useT } from "@/components/i18n";
import { Button } from "@/components/ui";
import { amendResultAction, approveResultsAction, archiveAssessmentAction, publishResultsAction, returnResultsAction } from "../../actions";

export function ReviewForms({ slug, assessmentId, canApprove, canReturn }: { slug: string; assessmentId: string; canApprove: boolean; canReturn: boolean }) {
  const t = useT();
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {canApprove && (
        <ActionForm action={approveResultsAction} successMessage={t("gradebook.review.approved")} className="space-y-3 rounded-lg border border-line p-3">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="assessmentId" value={assessmentId} />
          <TextareaField name="comment" label={t("gradebook.review.approveComment")} maxLength={1000} rows={2} />
          <SubmitButton>{t("gradebook.review.approve")}</SubmitButton>
        </ActionForm>
      )}
      {canReturn && (
        <ActionForm action={returnResultsAction} successMessage={t("gradebook.review.returned")} className="space-y-3 rounded-lg border border-line p-3">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="assessmentId" value={assessmentId} />
          <TextareaField name="comment" label={t("gradebook.review.returnComment")} hint={t("gradebook.review.returnHint")} required maxLength={1000} rows={2} />
          <SubmitButton variant="secondary">{t("gradebook.review.return")}</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}

export function PublishForm({ slug, assessmentId }: { slug: string; assessmentId: string }) {
  const t = useT();
  return (
    <ActionForm action={publishResultsAction} confirm={t("gradebook.review.publishConfirm")} successMessage={t("gradebook.review.published")}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="assessmentId" value={assessmentId} />
      <SubmitButton>{t("gradebook.review.publish")}</SubmitButton>
    </ActionForm>
  );
}

export function ArchiveForm({ slug, assessmentId, redirectTo }: { slug: string; assessmentId: string; redirectTo: string }) {
  const t = useT();
  return (
    <ActionForm action={archiveAssessmentAction} confirm={t("gradebook.assessment.archiveConfirm")} redirectTo={redirectTo}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="assessmentId" value={assessmentId} />
      <SubmitButton variant="secondary" size="sm">
        {t("gradebook.assessment.archive")}
      </SubmitButton>
    </ActionForm>
  );
}

const MARKS = ["graded", "absent", "excused", "missing"] as const;

export function AmendResult({ slug, resultId, name, score, mark, maxScore }: { slug: string; resultId: string; name: string; score: number | null; mark: string; maxScore: number }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="w-full">
      <Button variant="ghost" size="sm" className="min-h-11" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <SquarePen aria-hidden className="h-4 w-4" />
        {open ? t("common.cancel") : t("gradebook.amend.open")}
      </Button>
      {open && (
        <div id={panelId} className="mt-2 animate-reveal rounded-lg border border-line bg-surface p-3">
          <ActionForm action={amendResultAction} successMessage={t("gradebook.amend.saved")} onSuccess={() => setOpen(false)} className="space-y-3">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="resultId" value={resultId} />
            <p className="text-sm font-semibold text-ink">{t("gradebook.amend.title", { name })}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                name="score"
                inputMode="decimal"
                label={t("gradebook.entry.score", { max: String(maxScore) })}
                defaultValue={score === null ? "" : String(score)}
                hint={t("gradebook.amend.scoreHint")}
              />
              <SelectField name="mark" label={t("gradebook.entry.mark")} required defaultValue={mark} options={MARKS.map((m) => ({ value: m, label: t(`gradebook.mark.${m}`) }))} />
            </div>
            <TextareaField name="reason" label={t("gradebook.amend.reason")} hint={t("gradebook.amend.reasonHint")} required maxLength={500} rows={2} />
            <SubmitButton>{t("gradebook.amend.save")}</SubmitButton>
          </ActionForm>
        </div>
      )}
    </div>
  );
}
