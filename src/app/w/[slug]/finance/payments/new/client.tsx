"use client";
// The payment form. Step 1 collects the payment and its split; the server checks it and answers
// with the figures the confirmation states. Step 2 records it. One request key belongs to the
// opened form, so a double tap or a retry after a lost response returns the first receipt.
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, WifiOff } from "lucide-react";
import { useLocale, useT } from "@/components/i18n";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { Alert, Card, CardHeader, buttonClass, cx } from "@/components/ui";
import { intlLocale } from "@/lib/i18n";
import { formatMoney, minorToDecimal, parseMoney, sumMinor } from "@/lib/money";
import type { ActionResult } from "@/server/errors";
import type { PaymentPreview, RecordedPayment } from "@/server/services/payments";
import { previewPaymentAction, recordPaymentAction } from "../actions";
import { defaultSplit, newRequestKey } from "../split";
import { fmtDate } from "../ui";

export interface FormInvoice {
  id: string;
  number: string;
  description: string;
  balanceMinor: number;
  overdueMinor: number;
  nextDue: string | null;
}

export function PaymentForm({
  slug,
  personId,
  currency,
  today,
  invoices,
  firstInvoiceId,
  methods,
}: {
  slug: string;
  personId: string;
  currency: string;
  today: string;
  invoices: FormInvoice[];
  firstInvoiceId: string | null;
  methods: { value: string; label: string; needsReference: boolean }[];
}) {
  const t = useT();
  const locale = intlLocale(useLocale());
  const router = useRouter();
  const [key, setKey] = useState<string>(newRequestKey);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [receivedOn, setReceivedOn] = useState(today);
  const [payerName, setPayerName] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  /** null = applied automatically, oldest due first. */
  const [custom, setCustom] = useState<Record<string, string> | null>(null);
  const [preview, setPreview] = useState<PaymentPreview | null>(null);
  const [error, setError] = useState<{ message: string; paymentId?: string } | null>(null);
  const [offline, setOffline] = useState(false);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);

  // Move keyboard and screen reader users to the confirmation when it opens.
  useEffect(() => {
    if (preview) heading.current?.focus();
  }, [preview]);

  const amountMinor = parseMoney(amount, currency);
  const auto = defaultSplit(amountMinor ?? 0, invoices, firstInvoiceId);
  const text = (id: string) => (custom ? (custom[id] ?? "") : auto.parts.has(id) ? minorToDecimal(auto.parts.get(id)!, currency) : "");
  const part = (id: string): number | null => (text(id).trim() === "" ? 0 : parseMoney(text(id), currency));
  const parts = invoices.map((i) => part(i.id));
  const assigned = sumMinor(parts.map((p) => p ?? 0));
  const owed = sumMinor(invoices.map((i) => i.balanceMinor));
  const tooMuch = amountMinor !== null && amountMinor > owed;
  const unassigned = sumMinor([amountMinor ?? 0, -assigned]);
  const needsReference = methods.find((m) => m.value === method)?.needsReference ?? false;
  const show = (minor: number) => formatMoney(minor, currency);

  const input = () => ({
    personId,
    currency,
    amount,
    method,
    receivedOn,
    payerName,
    reference,
    note,
    allocations: invoices.map((i) => ({ invoiceId: i.id, amount: text(i.id) })).filter((a) => a.amount.trim() !== ""),
    requestKey: key,
  });

  const editPart = (id: string, value: string) => setCustom({ ...Object.fromEntries(invoices.map((i) => [i.id, text(i.id)])), [id]: value });

  const review = async () => {
    setError(null);
    const res = await previewPaymentAction(slug, input());
    // A key that was used already: the payment is recorded. The form shows the message; add the links.
    if (!res.ok && typeof res.error.data?.paymentId === "string") setError({ message: "", paymentId: res.error.data.paymentId });
    return res;
  };

  const record = () => {
    setOffline(false);
    start(async () => {
      let res: ActionResult<RecordedPayment>;
      try {
        res = await recordPaymentAction(slug, input());
      } catch {
        // Unknown outcome: keep the same key so Retry can't record the money twice.
        setOffline(true);
        return;
      }
      if (!res.ok) {
        // Back to the form with fresh balances; nothing was recorded by this attempt.
        setError({ message: res.error.message, paymentId: res.error.data?.paymentId as string | undefined });
        setPreview(null);
        router.refresh();
        return;
      }
      setDone(true);
      router.push(`/w/${slug}/finance/receipts/${res.data.id}?issued=1`);
    });
  };

  const startAgain = () => {
    setKey(newRequestKey());
    setAmount("");
    setReference("");
    setNote("");
    setCustom(null);
    setError(null);
    router.refresh();
  };

  return (
    <>
      {error && !preview && (
        <Alert tone="error" className="mb-4" title={error.message || undefined}>
          {error.paymentId && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Link href={`/w/${slug}/finance/receipts/${error.paymentId}`} className={buttonClass("secondary")}>
                {t("payments.new.openReceipt")}
              </Link>
              <button type="button" onClick={startAgain} className={buttonClass("secondary")}>
                {t("payments.new.startAgain")}
              </button>
            </div>
          )}
        </Alert>
      )}

      {preview && (
        <Card aria-labelledby="confirm-h" className="mb-5">
          <div className="space-y-4 p-4 sm:p-5">
            <h2 id="confirm-h" ref={heading} tabIndex={-1} className="scroll-mt-32 text-lg font-semibold">
              {t("payments.confirm.title")}
            </h2>
            <p className="break-words">
              {t("payments.confirm.statement", {
                amount: show(preview.amountMinor),
                learner: preview.learnerName,
                number: preview.learnerNumber,
                method: methods.find((m) => m.value === preview.method)?.label,
                date: fmtDate(receivedOn, locale),
              })}
            </p>
            {preview.duplicates.length > 0 && (
              <Alert tone="warning" title={t("payments.confirm.duplicateTitle")}>
                <p>{t("payments.confirm.duplicateBody")}</p>
                <ul className="mt-1 list-disc pl-4">
                  {preview.duplicates.map((d) => (
                    <li key={d.paymentId}>
                      {/* A new tab keeps this unfinished payment open. */}
                      <a href={`/w/${slug}/finance/receipts/${d.paymentId}`} target="_blank" rel="noreferrer" className="font-medium underline">
                        {d.receiptNumber}
                      </a>{" "}
                      · {fmtDate(d.receivedOn, locale)} · {t(`payments.confirm.same_${d.reason}`)}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
            <ul className="divide-y divide-line rounded-lg border border-line">
              {preview.invoices.map((i) => (
                <li key={i.invoiceId} className="px-3 py-2 text-sm">
                  <p className="break-words font-medium">
                    {i.number} · {i.description}
                  </p>
                  <dl className="mt-1 space-y-0.5">
                    <Line label={t("payments.field.balance")} value={show(sumMinor([i.balanceAfterMinor, i.thisPaymentMinor]))} />
                    <Line label={t("payments.field.thisPayment")} value={show(i.thisPaymentMinor)} />
                    <Line label={t("payments.field.balanceAfter")} value={show(i.balanceAfterMinor)} strong />
                  </dl>
                </li>
              ))}
            </ul>
            <dl className="rounded-lg bg-surface-2 px-3 py-2">
              <Line label={t("payments.receipt.remaining")} value={show(preview.remainingMinor)} strong />
            </dl>
            <p className="text-sm text-ink-muted">{t("payments.confirm.final")}</p>
            {offline && (
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-sm text-warn">
                <WifiOff aria-hidden className="h-4 w-4" />
                <span className="flex-1">{t("payments.confirm.lost")}</span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={pending || done} onClick={record} className={buttonClass("primary")}>
                {(pending || done) && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
                {offline ? t("common.retry") : t("payments.confirm.record")}
              </button>
              <button type="button" disabled={pending || done} onClick={() => setPreview(null)} className={buttonClass("secondary")}>
                {t("payments.confirm.back")}
              </button>
            </div>
          </div>
        </Card>
      )}

      {/* Kept mounted while confirming, so "Change" returns to the same values. */}
      <div hidden={!!preview}>
        <ActionForm
          action={review}
          refresh={false}
          onSuccess={(data) => {
            setOffline(false);
            setPreview(data as PaymentPreview);
          }}
        >
          <Card className="mb-5">
            <CardHeader title={t("payments.new.details")} description={t("payments.new.detailsHint", { currency })} />
            <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
              <TextField
                name="amount"
                label={t("payments.new.amount", { currency })}
                hint={t("payments.new.amountHint", { balance: show(owed) })}
                required
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <SelectField name="method" label={t("payments.field.method")} required options={methods} placeholder={t("payments.new.chooseMethod")} value={method} onChange={(e) => setMethod(e.target.value)} />
              <TextField name="receivedOn" label={t("payments.field.receivedOn")} hint={t("payments.new.receivedOnHint")} required type="date" max={today} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
              <TextField
                name="reference"
                label={t("payments.field.reference")}
                hint={t("payments.new.referenceHint")}
                required={needsReference}
                maxLength={120}
                autoComplete="off"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
              <TextField name="payerName" label={t("payments.field.payer")} hint={t("payments.new.payerHint")} maxLength={200} autoComplete="off" value={payerName} onChange={(e) => setPayerName(e.target.value)} />
              <TextareaField name="note" label={t("payments.field.note")} hint={t("payments.new.noteHint")} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </Card>

          <Card className="mb-5">
            <CardHeader
              title={t("payments.new.split")}
              description={custom ? t("payments.new.splitCustom") : firstInvoiceId ? t("payments.new.splitFirst") : t("payments.new.splitAuto")}
              actions={
                custom ? (
                  <button type="button" onClick={() => setCustom(null)} className={buttonClass("secondary")}>
                    {t("payments.new.splitReset")}
                  </button>
                ) : undefined
              }
            />
            <ul className="divide-y divide-line">
              {invoices.map((i, n) => {
                const p = parts[n];
                const over = p !== null && p > i.balanceMinor;
                return (
                  <li key={i.id} className="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_14rem] sm:px-5">
                    <div className="min-w-0 text-sm">
                      <p className="break-words font-medium">
                        {i.number} · {i.description}
                      </p>
                      <dl className="mt-1 max-w-sm space-y-0.5">
                        <Line label={t("payments.field.balance")} value={show(i.balanceMinor)} />
                        {i.overdueMinor > 0 && <Line label={t("payments.field.overdue")} value={show(i.overdueMinor)} className="text-warn" />}
                        {i.nextDue && <Line label={t("payments.field.due")} value={i.nextDue} />}
                        <Line label={t("payments.field.balanceAfter")} value={p === null || over ? "—" : show(sumMinor([i.balanceMinor, -p]))} strong />
                      </dl>
                    </div>
                    <TextField
                      name={`allocations.${i.id}`}
                      label={t("payments.new.apply", { currency, number: i.number })}
                      hint={over ? <span className="text-danger">{t("payments.error.overpay")}</span> : undefined}
                      inputMode="decimal"
                      autoComplete="off"
                      value={text(i.id)}
                      onChange={(e) => editPart(i.id, e.target.value)}
                    />
                  </li>
                );
              })}
            </ul>
            <div aria-live="polite" className="space-y-3 border-t border-line px-4 py-3 sm:px-5">
              <dl className="max-w-md space-y-0.5 text-sm">
                <Line label={t("payments.new.assigned")} value={show(assigned)} />
                {!tooMuch && unassigned !== 0 && amountMinor !== null && <Line label={t(unassigned > 0 ? "payments.new.unassigned" : "payments.new.overAssigned")} value={show(Math.abs(unassigned))} className="text-danger" />}
                <Line label={t("payments.receipt.remaining")} value={amountMinor === null || tooMuch ? "—" : show(sumMinor([owed, -amountMinor]))} strong />
              </dl>
              {tooMuch && <Alert tone="error">{t("payments.error.overpayTotal")}</Alert>}
            </div>
          </Card>
          <SubmitButton size="lg" className="w-full sm:w-auto">
            {t("payments.new.review")}
          </SubmitButton>
        </ActionForm>
      </div>
    </>
  );
}

function Line({ label, value, strong, className }: { label: string; value: string; strong?: boolean; className?: string }) {
  return (
    <div className={cx("flex flex-wrap justify-between gap-x-3", strong && "font-semibold", className)}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
