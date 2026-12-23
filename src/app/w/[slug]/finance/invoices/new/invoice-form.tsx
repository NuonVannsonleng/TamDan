"use client";
// Two steps on one page: the form stays mounted (and keeps its values) while the preview shows.
import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ActionForm, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useLocale, useT } from "@/components/i18n";
import { Alert, Card, CardHeader, buttonClass } from "@/components/ui";
import { intlLocale } from "@/lib/i18n";
import type { SinglePreview } from "@/server/services/fees";
import { issueInvoiceAction, previewInvoiceAction } from "../actions";
import { ItemRows, ScheduleRows, newKey } from "../fields";
import { InvoiceLines, ScheduleList } from "../lines";

export function InvoiceForm({ slug, personId, currency, today, awards }: { slug: string; personId: string; currency: string; today: string; awards: { id: string; label: string }[] }) {
  const t = useT();
  const locale = intlLocale(useLocale());
  const [cur, setCur] = useState(currency);
  const [requestKey] = useState(newKey);
  const [preview, setPreview] = useState<SinglePreview | null>(null);
  const saved = useRef<FormData | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  const showing = preview !== null;
  useEffect(() => {
    if (showing) heading.current?.focus();
  }, [showing]);

  const confirmIssue = async () => {
    const fd = new FormData();
    for (const [k, v] of saved.current!.entries()) fd.append(k, v);
    fd.set("previewHash", preview!.hash);
    fd.set("requestKey", requestKey);
    const r = await issueInvoiceAction(fd);
    if (!r.ok && r.error.data?.stale) {
      // A scholarship changed meanwhile: show the new figures next to the message.
      const again = await previewInvoiceAction(saved.current!);
      if (again.ok) setPreview(again.data);
    }
    return r;
  };

  return (
    <>
      <div hidden={showing}>
        <Card className="p-4 sm:p-6">
          <ActionForm
            action={(fd) => {
              saved.current = fd;
              return previewInvoiceAction(fd);
            }}
            onSuccess={(d) => setPreview(d as SinglePreview)}
            refresh={false}
            className="space-y-6"
          >
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="personId" value={personId} />
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <TextField name="description" label={t("fees.single.description")} hint={t("fees.single.descriptionHint")} required maxLength={200} />
              <TextField name="currency" label={t("fees.currency")} hint={t("fees.currencyHint")} required maxLength={3} autoCapitalize="characters" value={cur} onChange={(e) => setCur(e.target.value)} />
            </div>
            <ItemRows initial={[]} currency={cur} />
            {awards.length > 0 && (
              <fieldset>
                <legend className="text-sm font-semibold text-ink">{t("fees.single.awards")}</legend>
                <p className="text-sm text-ink-muted">{t("fees.single.awardsHint")}</p>
                <ul className="mt-1">
                  {awards.map((a) => (
                    <li key={a.id}>
                      <label className="flex min-h-11 items-center gap-3 text-sm text-ink">
                        <input type="checkbox" name="awardIds" value={a.id} className="h-5 w-5 shrink-0 accent-brand-700" />
                        <span className="break-words">{a.label}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}
            <ScheduleRows initial={[{ dueDate: today, percent: "100" }]} />
            <TextareaField name="note" label={t("fees.single.note")} hint={t("fees.single.noteHint")} maxLength={500} rows={2} />
            <SubmitButton>{t("fees.preview.show")}</SubmitButton>
          </ActionForm>
        </Card>
      </div>
      {preview && (
        <Card>
          <div ref={heading} tabIndex={-1}>
            <CardHeader title={t("fees.preview.title")} description={t("fees.preview.nothingYet")} />
          </div>
          <div className="space-y-5 p-4 sm:p-6">
            <p className="break-words font-medium text-ink">{preview.description}</p>
            {preview.skippedAwards.length > 0 && (
              <Alert tone="warning" title={t("fees.preview.skippedTitle")}>
                {t("fees.preview.skippedBody", { names: preview.skippedAwards.join(", ") })}
              </Alert>
            )}
            <InvoiceLines lines={preview.lines.map((l) => ({ kind: l.kind, description: l.description, amountMinor: l.amountMinor }))} currency={preview.currency} totalMinor={preview.totalMinor} t={t} />
            <ScheduleList installments={preview.installments} currency={preview.currency} t={t} locale={locale} />
            <ActionForm action={confirmIssue} redirectTo={(d) => `/w/${slug}/finance/invoices/${(d as { id: string }).id}`}>
              <div className="flex flex-wrap gap-2">
                <SubmitButton>{t("fees.single.issue")}</SubmitButton>
                <button type="button" className={buttonClass("secondary")} onClick={() => setPreview(null)}>
                  <ArrowLeft aria-hidden className="h-4 w-4" />
                  {t("fees.preview.change")}
                </button>
              </div>
            </ActionForm>
          </div>
        </Card>
      )}
    </>
  );
}
