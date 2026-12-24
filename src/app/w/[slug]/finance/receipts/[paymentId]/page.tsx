// A receipt, rendered only from the stored snapshot and the payment, so a reprint is always the same
// document. One narrow column fits an A4 sheet, a receipt roll and a phone. Readable by finance
// staff, the learner and guardians with fee visibility; everyone else gets "not found".
import Link from "next/link";
import { notFound } from "next/navigation";
import { Undo2 } from "lucide-react";
import { Alert, Card, CardHeader, LinkButton, cx } from "@/components/ui";
import { ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { TEST_REFERENCE } from "@/server/services/khqr-provider";
import { getLocale, getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getReceipt } from "@/server/services/payments";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { reversePaymentAction } from "../../payments/actions";
import { firstParam, fmtDate, fmtDateTime } from "../../payments/ui";
import { PrintReceipt } from "./print";

export async function generateMetadata() {
  return { title: (await getT())("payments.receipt.title") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ slug: string; paymentId: string }>; searchParams: Promise<SP> }) {
  const { slug, paymentId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  let r: Awaited<ReturnType<typeof getReceipt>>;
  try {
    r = await getReceipt(ctx, paymentId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const s = r.snapshot;
  const staff = r.access === "staff";
  const roll = firstParam(sp.paper) === "roll";
  const show = (minor: number) => formatMoney(minor, s.currency);
  const here = `/w/${slug}/finance/receipts/${r.id}`;
  const back = staff ? { href: `/w/${slug}/finance/payments`, label: t("payments.list.title") } : { href: `/w/${slug}/fees?learner=${r.personId}`, label: t("payments.portal.title") };

  return (
    <>
      {/* The global print style is A4. For a roll, use the paper chosen in the print window. */}
      {roll && <style>{"@page{size:auto;margin:3mm}"}</style>}
      <div className="print:hidden">
        <Link href={back.href} className="mb-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {back.label}
        </Link>
        {firstParam(sp.issued) === "1" && !r.reversal && (
          <Alert tone="success" className="mb-4" title={t("payments.receipt.issued", { number: r.receiptNumber })}>
            {t("payments.receipt.issuedBody")}
          </Alert>
        )}
        <div className="mb-2 flex flex-wrap gap-2">
          <PrintReceipt />
          <LinkButton href={roll ? here : `${here}?paper=roll`} variant="secondary">
            {t(roll ? "payments.receipt.useA4" : "payments.receipt.useRoll")}
          </LinkButton>
          {staff && can(ctx, "payments.record") && (
            <LinkButton href={`/w/${slug}/finance/payments/new?student=${r.personId}`} variant="secondary">
              {t("payments.receipt.another")}
            </LinkButton>
          )}
        </div>
        <p className="mb-4 text-xs text-ink-muted">{t(roll ? "payments.receipt.rollHint" : "payments.receipt.a4Hint")}</p>
      </div>

      <article
        aria-labelledby="receipt-h"
        className={cx(
          "mx-auto rounded-2xl border border-line bg-card card-shadow p-4 text-ink print:rounded-none print:border-0 print:p-0 print:text-black",
          roll ? "max-w-[76mm] text-sm print:max-w-full print:text-[9pt]" : "max-w-2xl sm:p-8 print:max-w-none",
        )}
      >
        {r.reversal && (
          <div className="mb-4 border-4 border-danger p-3 text-center text-danger print:border-black print:text-black">
            <p className={cx("font-bold uppercase tracking-wide", roll ? "text-2xl" : "text-4xl")}>{t("payments.receipt.reversed")}</p>
            <p className="mt-1 font-medium">{t("payments.receipt.reversedOn", { number: r.reversal.number, date: fmtDate(r.reversal.reversedOn, locale) })}</p>
            {r.reversal.reason && (
              // The reason is for staff; it is never on paper handed to a family.
              <p className="mt-1 break-words text-sm print:hidden">
                {t("payments.receipt.reason")}: {r.reversal.reason}
              </p>
            )}
            <p className="mt-1 text-sm">{t("payments.receipt.reversedBody")}</p>
          </div>
        )}
        <header className="border-b border-line pb-3 print:border-black">
          <p className="break-words font-semibold">{s.institutionName}</p>
          <h1 id="receipt-h" className={cx("mt-1 font-semibold", roll ? "text-lg" : "text-2xl")}>
            {t("payments.receipt.title")} {r.receiptNumber}
          </h1>
        </header>
        <dl className="space-y-1 border-b border-line py-3 print:border-black">
          <Row label={t("payments.field.receivedOn")} value={fmtDate(s.receivedOn, locale)} />
          <Row label={t("payments.field.learner")} value={s.learnerLocalName && s.learnerLocalName !== s.learnerName ? `${s.learnerName} · ${s.learnerLocalName}` : s.learnerName} />
          <Row label={t("payments.field.learnerNumber")} value={s.learnerNumber} />
          {s.payerName && <Row label={t("payments.field.payer")} value={s.payerName} />}
          <Row label={t("payments.field.method")} value={t(`payments.method.${s.method}`)} />
          {s.reference && <Row label={t("payments.field.reference")} value={s.reference} />}
        </dl>
        <dl className="border-b border-line py-3 print:border-black">
          <Row label={t("payments.receipt.amountReceived")} value={show(s.amountMinor)} big={!roll} strong />
        </dl>
        <section aria-labelledby="applied-h" className="border-b border-line py-3 print:border-black">
          <h2 id="applied-h" className="font-semibold">
            {t("payments.receipt.applied")}
          </h2>
          <ul className="mt-1 space-y-3">
            {s.invoices.map((i) => (
              <li key={i.invoiceId} className="break-inside-avoid">
                <p className="break-words font-medium">
                  {i.number} · {i.description}
                </p>
                <dl className="mt-0.5 space-y-0.5 pl-3">
                  <Row label={t("payments.receipt.invoiceTotal")} value={show(i.totalMinor)} />
                  <Row label={t("payments.receipt.paidBefore")} value={show(i.paidBeforeMinor)} />
                  <Row label={t("payments.field.thisPayment")} value={show(i.thisPaymentMinor)} />
                  <Row label={t("payments.receipt.invoiceBalance")} value={show(i.balanceAfterMinor)} strong />
                </dl>
              </li>
            ))}
          </ul>
        </section>
        <dl className="py-3">
          <Row label={t("payments.receipt.remaining")} value={show(s.remainingMinor)} big={!roll} strong />
        </dl>
        <p className="text-xs text-ink-muted print:text-black">{t("payments.receipt.remainingHint", { currency: s.currency })}</p>
        <footer className="mt-3 space-y-2 border-t border-line pt-3 text-sm print:border-black">
          <p>{s.method === "khqr" ? t(s.reference?.startsWith(TEST_REFERENCE) ? "khqr.receiptTest" : "khqr.receipt") : t("payments.receipt.cashier", { name: s.cashierName })}</p>
          {s.receiptNote && <p className="whitespace-pre-line break-words">{s.receiptNote}</p>}
          {!s.reference?.startsWith(TEST_REFERENCE) && <p className="text-ink-muted print:text-black">{t("payments.receipt.statement")}</p>}
        </footer>
      </article>

      {staff && (
        <div className="mx-auto mt-5 max-w-2xl space-y-5 print:hidden">
          <Card>
            <CardHeader title={t("payments.receipt.staffOnly")} />
            <dl className="space-y-1 p-4 text-sm sm:p-5">
              <Row label={t("payments.receipt.recordedAt")} value={fmtDateTime(r.recordedAt, locale, ctx.institution.timezone)} />
              <Row label={t("payments.field.note")} value={r.note ?? "—"} />
            </dl>
          </Card>
          {r.canReverse && (
            <Card>
              <CardHeader title={t("payments.reverse.title")} description={t("payments.reverse.intro")} />
              <ActionForm action={reversePaymentAction} className="space-y-4 p-4 sm:p-5" confirm={t("payments.reverse.confirm", { number: r.receiptNumber, amount: show(s.amountMinor) })}>
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="paymentId" value={r.id} />
                <Alert tone="warning">{t("payments.reverse.noMoney")}</Alert>
                <TextareaField name="reason" label={t("payments.reverse.reason")} hint={t("payments.reverse.reasonHint")} required maxLength={500} />
                <SubmitButton variant="danger">
                  <Undo2 aria-hidden className="h-4 w-4" />
                  {t("payments.reverse.action")}
                </SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

function Row({ label, value, strong, big }: { label: string; value: string; strong?: boolean; big?: boolean }) {
  return (
    <div className={cx("flex flex-wrap items-baseline justify-between gap-x-4", strong && "font-semibold", big && "text-lg")}>
      <dt className={strong ? undefined : "text-ink-muted print:text-black"}>{label}</dt>
      <dd className="min-w-0 break-words text-right tabular-nums">{value}</dd>
    </div>
  );
}
