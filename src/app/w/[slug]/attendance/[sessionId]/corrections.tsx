"use client";
// Authorised correction of a submitted mark. A reason is required; the server records the old
// value, new value, editor and time, and keeps the original submission.
import { useId, useState } from "react";
import { SquarePen } from "lucide-react";
import { ActionForm, SubmitButton, TextareaField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { Sheet } from "@/components/sheet";
import { Button, cx } from "@/components/ui";
import { MARK_STYLE } from "../badges";
import { MARK_KEYS, type MarkKey } from "../rate";
import { correctEntryAction } from "../actions";

export function CorrectEntry({ slug, entryId, name, current }: { slug: string; entryId: string; name: string; current: MarkKey }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="min-h-11" aria-haspopup="dialog" aria-label={t("attendance.submitted.correctTitle", { name })} onClick={() => setOpen(true)}>
        <SquarePen aria-hidden className="h-4 w-4" />
        {t("attendance.submitted.correct")}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} label={t("attendance.submitted.correctTitle", { name })}>
        <ActionForm action={correctEntryAction} successMessage={t("attendance.submitted.saved")} onSuccess={() => setOpen(false)} className="space-y-4">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="entryId" value={entryId} />
          <h2 className="text-lg font-semibold text-heading">{t("attendance.submitted.correctTitle", { name })}</h2>
          <MarkChoice current={current} />
          <TextareaField name="reason" label={t("attendance.submitted.reason")} hint={t("attendance.submitted.reasonHint")} required maxLength={500} rows={2} />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <SubmitButton>{t("attendance.submitted.saveCorrection")}</SubmitButton>
          </div>
        </ActionForm>
      </Sheet>
    </>
  );
}

function MarkChoice({ current }: { current: MarkKey }) {
  const t = useT();
  const { fields } = useFormState();
  const [value, setValue] = useState<MarkKey | "">("");
  const name = useId();
  return (
    <fieldset aria-describedby={fields.newStatus ? `${name}-err` : undefined}>
      <legend className="mb-1 text-sm font-medium text-ink">
        {t("attendance.submitted.newMark")}
        <span className="text-danger" aria-hidden>
          {" "}
          *
        </span>
      </legend>
      <div className="grid grid-cols-3 gap-1.5">
        {MARK_KEYS.filter((k) => k !== current).map((k) => {
          const s = MARK_STYLE[k];
          const on = value === k;
          return (
            <label
              key={k}
              className={cx(
                "flex min-h-12 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 text-sm font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-brand-600",
                on ? s.on : cx("bg-card", s.off),
              )}
            >
              <input type="radio" name="newStatus" value={k} checked={on} onChange={() => setValue(k)} className="sr-only" />
              <s.Icon aria-hidden className="h-5 w-5" />
              {t(`attendance.mark.${k}`)}
            </label>
          );
        })}
      </div>
      {fields.newStatus && (
        <p id={`${name}-err`} className="mt-1 text-sm text-danger">
          {fields.newStatus}
        </p>
      )}
    </fieldset>
  );
}
