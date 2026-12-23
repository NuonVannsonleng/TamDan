"use client";
// Authorised correction of a submitted mark. A reason is required; the server records the old
// value, new value, editor and time, and keeps the original submission.
import { useId, useState } from "react";
import { SquarePen } from "lucide-react";
import { ActionForm, SubmitButton, TextareaField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { Button, cx } from "@/components/ui";
import { MARK_STYLE } from "../badges";
import { MARK_KEYS, type MarkKey } from "../rate";
import { correctEntryAction } from "../actions";

export function CorrectEntry({ slug, entryId, name, current }: { slug: string; entryId: string; name: string; current: MarkKey }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="w-full">
      <Button variant="ghost" size="sm" className="min-h-11" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <SquarePen aria-hidden className="h-4 w-4" />
        {open ? t("common.cancel") : t("attendance.submitted.correct")}
      </Button>
      {open && (
        <div id={panelId} className="mt-2 animate-reveal rounded-lg border border-line bg-surface p-3">
          <ActionForm action={correctEntryAction} successMessage={t("attendance.submitted.saved")} onSuccess={() => setOpen(false)} className="space-y-3">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="entryId" value={entryId} />
            <p className="text-sm font-semibold text-ink">{t("attendance.submitted.correctTitle", { name })}</p>
            <MarkChoice current={current} />
            <TextareaField name="reason" label={t("attendance.submitted.reason")} hint={t("attendance.submitted.reasonHint")} required maxLength={500} rows={2} />
            <SubmitButton>{t("attendance.submitted.saveCorrection")}</SubmitButton>
          </ActionForm>
        </div>
      )}
    </div>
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
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {MARK_KEYS.filter((k) => k !== current).map((k) => {
          const s = MARK_STYLE[k];
          const on = value === k;
          return (
            <label
              key={k}
              className={cx(
                "flex min-h-12 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-2 px-2 text-sm font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-brand-600",
                on ? s.on : cx("bg-white", s.off),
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
