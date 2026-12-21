"use client";
// Submit text and up to 3 files. One submit key per attempt: a retry after a lost response reuses
// it (the server returns the stored attempt); a new key is made after a confirmed submission.
import { useRef, useState } from "react";
import { ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { Alert } from "@/components/ui";
import { useT } from "@/components/i18n";
import { submitAssignmentAction } from "../actions";
import { ACCEPT_ATTR, MAX_FILE_BYTES, MAX_FILES, REQUEST_LIMIT_BYTES } from "../limits";

const newKey = () => crypto.randomUUID();

export function SubmitForm({ slug, assessmentId, willBeLate, resubmit }: { slug: string; assessmentId: string; willBeLate: boolean; resubmit: boolean }) {
  const t = useT();
  const [key, setKey] = useState(newKey);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /** Returns the problem (and shows it), or null when the chosen files can be sent. */
  const checkFiles = (): string | null => {
    const files = Array.from(fileRef.current?.files ?? []);
    let problem: string | null = null;
    const big = files.find((f) => f.size > MAX_FILE_BYTES);
    if (files.length > MAX_FILES) problem = t("assignments.error.tooManyFiles");
    else if (big) problem = t("assignments.error.fileTooLargeNamed", { name: big.name });
    else if (files.reduce((s, f) => s + f.size, 0) > REQUEST_LIMIT_BYTES) problem = t("assignments.error.requestTooLarge", { mb: String(Math.floor(REQUEST_LIMIT_BYTES / 1_000_000)) });
    setFileError(problem);
    return problem;
  };

  return (
    // Block the submit in the browser when the files cannot be sent (the server re-checks anyway).
    <div
      onSubmitCapture={(e) => {
        if (checkFiles()) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
    <ActionForm
      action={submitAssignmentAction}
      successMessage={t("assignments.submit.done")}
      resetOnSuccess
      onSuccess={() => setKey(newKey())}
      className="space-y-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="assessmentId" value={assessmentId} />
      <input type="hidden" name="submitKey" value={key} />
      {willBeLate && <Alert tone="warning">{t("assignments.submit.lateWarning")}</Alert>}
      <TextareaField name="body" label={t("assignments.submit.body")} hint={t("assignments.submit.bodyHint")} maxLength={20000} rows={6} />
      <div>
        <label htmlFor="files" className="mb-1 block text-sm font-medium text-ink">
          {t("assignments.submit.files")}
          <span className="ml-1 text-xs font-normal text-ink-muted">({t("common.optional")})</span>
        </label>
        <input
          ref={fileRef}
          id="files"
          name="files"
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          onChange={checkFiles}
          aria-describedby="files-hint"
          aria-invalid={!!fileError}
          className="block w-full min-h-11 rounded-lg border border-line bg-white px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1.5"
        />
        <p id="files-hint" className="mt-1 text-xs text-ink-muted">
          {t("assignments.submit.filesHint", { n: MAX_FILES, mb: String(MAX_FILE_BYTES / 1_000_000) })}
        </p>
        {fileError && <p className="mt-1 text-sm text-danger">{fileError}</p>}
      </div>
      <SubmitButton>{resubmit ? t("assignments.submit.resubmit") : t("assignments.submit.submit")}</SubmitButton>
    </ActionForm>
    </div>
  );
}
