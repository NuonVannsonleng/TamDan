"use client";
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { Card, CardHeader } from "@/components/ui";
import { recordCreditAction, recordPaymentAction, reverseEntryAction, voidInvoiceAction } from "../../actions";

export function PaymentForm({ invoiceId, currency, left, today, requestKey }: { invoiceId: string; currency: string; left: string; today: string; requestKey: string }) {
  const t = useT();
  const [key] = useState(requestKey);
  return (
    <Card>
      <CardHeader title={t("platform.recordPayment")} description={t("platform.recordPaymentHint")} />
      <ActionForm action={recordPaymentAction} className="space-y-4 p-4 sm:p-5">
        <input type="hidden" name="invoiceId" value={invoiceId} />
        <input type="hidden" name="requestKey" value={key} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="amount" label={t("platform.amountIn", { currency })} required inputMode="decimal" defaultValue={left} />
          <TextField name="receivedOn" type="date" label={t("platform.receivedOn")} required defaultValue={today} max={today} />
          <SelectField name="method" label={t("platform.method")} required options={["bank_transfer", "cash", "other"].map((m) => ({ value: m, label: t(`subscription.method.${m}`) }))} />
          <TextField name="reference" label={t("platform.reference")} hint={t("platform.referenceHint")} maxLength={120} />
        </div>
        <SubmitButton>{t("platform.recordPayment")}</SubmitButton>
      </ActionForm>
    </Card>
  );
}

export function CreditForm({ invoiceId, currency, requestKey }: { invoiceId: string; currency: string; requestKey: string }) {
  const t = useT();
  const [key] = useState(requestKey);
  return (
    <details className="rounded-2xl border border-line bg-card card-shadow">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium sm:px-5">{t("platform.credit")}</summary>
      <ActionForm action={recordCreditAction} className="space-y-4 border-t border-line p-4 sm:p-5">
        <p className="text-sm text-ink-muted">{t("platform.creditHint")}</p>
        <input type="hidden" name="invoiceId" value={invoiceId} />
        <input type="hidden" name="requestKey" value={key} />
        <TextField name="amount" label={t("platform.amountIn", { currency })} required inputMode="decimal" />
        <TextField name="reason" label={t("subscription.reason")} required maxLength={300} />
        <SubmitButton variant="secondary">{t("platform.credit")}</SubmitButton>
      </ActionForm>
    </details>
  );
}

export function VoidForm({ invoiceId, renewal }: { invoiceId: string; renewal: boolean }) {
  const t = useT();
  return (
    <details className="rounded-2xl border border-line bg-card card-shadow">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium sm:px-5">{t("platform.void")}</summary>
      <ActionForm action={voidInvoiceAction} confirm={t(renewal ? "platform.voidRenewalConfirm" : "platform.voidConfirm")} className="space-y-4 border-t border-line p-4 sm:p-5">
        <input type="hidden" name="invoiceId" value={invoiceId} />
        <TextField name="reason" label={t("subscription.reason")} required maxLength={300} />
        <SubmitButton variant="danger">{t("platform.void")}</SubmitButton>
      </ActionForm>
    </details>
  );
}

export function ReverseForm({ entryId, settled }: { entryId: string; settled: boolean }) {
  const t = useT();
  return (
    <details className="no-print mt-1">
      <summary className="inline-flex min-h-8 cursor-pointer items-center text-sm text-brand-700 underline">{t("platform.reverse")}</summary>
      <ActionForm action={reverseEntryAction} confirm={t(settled ? "platform.reverseSettledConfirm" : "platform.reverseConfirm")} className="mt-2 max-w-sm space-y-3">
        <input type="hidden" name="entryId" value={entryId} />
        <TextField name="reason" label={t("subscription.reason")} required maxLength={300} />
        <SubmitButton variant="secondary" size="sm">
          {t("platform.reverse")}
        </SubmitButton>
      </ActionForm>
    </details>
  );
}
