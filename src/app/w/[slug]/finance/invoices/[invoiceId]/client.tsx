"use client";
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useT } from "@/components/i18n";
import { adjustInvoiceAction, voidInvoiceAction } from "../actions";
import { newKey } from "../fields";

export function AdjustForm({ slug, invoiceId, currency, saved }: { slug: string; invoiceId: string; currency: string; saved: string | null }) {
  const t = useT();
  // Mounted again after each saved adjustment, so every opened form has its own key.
  const [requestKey] = useState(newKey);
  return (
    <ActionForm action={adjustInvoiceAction} className="space-y-4" confirm={t("fees.adjust.confirm")}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <input type="hidden" name="requestKey" value={requestKey} />
      {saved && (
        <p role="status" className="text-sm text-ink-muted">
          {t("fees.adjust.latest", { number: saved })}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="kind"
          label={t("fees.adjust.what")}
          required
          options={[
            { value: "credit", label: t("fees.adjust.kind.credit") },
            { value: "charge", label: t("fees.adjust.kind.charge") },
          ]}
        />
        <TextField name="amount" label={t("fees.items.amountIn", { currency })} required inputMode="decimal" autoComplete="off" maxLength={24} />
      </div>
      <TextareaField name="reason" label={t("fees.reason")} hint={t("fees.adjust.reasonHint")} required maxLength={500} rows={2} />
      <SubmitButton>{t("fees.adjust.save")}</SubmitButton>
    </ActionForm>
  );
}

export function VoidForm({ slug, invoiceId }: { slug: string; invoiceId: string }) {
  const t = useT();
  return (
    <ActionForm action={voidInvoiceAction} className="space-y-4" confirm={t("fees.void.confirm")}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <TextareaField name="reason" label={t("fees.reason")} hint={t("fees.staffReasonHint")} required maxLength={500} rows={2} />
      <SubmitButton variant="danger">{t("fees.void.action")}</SubmitButton>
    </ActionForm>
  );
}
