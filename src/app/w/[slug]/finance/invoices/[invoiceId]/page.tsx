// One invoice: for finance staff, the learner, and guardians whose link allows fees. Everyone else
// gets "not found". Prints on A4 without the controls.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Banknote } from "lucide-react";
import { Alert, Card, CardHeader, LinkButton } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getInvoice } from "@/server/services/fees";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../../reports/print-button";
import { InvoiceStateBadge, Money, fmtDate } from "../ui";
import { InvoiceLines, cellTd, cellTh } from "../lines";
import { AdjustForm, VoidForm } from "./client";

export async function generateMetadata() {
  return { title: (await getT())("fees.invoice.title") };
}

const caption = "mb-1 text-left text-sm font-semibold text-ink";
const right = "whitespace-nowrap text-right tabular-nums";

export default async function InvoicePage({ params }: { params: Promise<{ slug: string; invoiceId: string }> }) {
  const { slug, invoiceId } = await params;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "fees")) notFound();
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/finance`;
  let d: Awaited<ReturnType<typeof getInvoice>>;
  try {
    d = await getInvoice(ctx, invoiceId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const { invoice: inv } = d;
  const money = (minor: number) => <Money minor={minor} currency={inv.currency} />;
  const isVoid = inv.status === "void";
  const back = d.access === "staff" ? { href: `${base}/students/${inv.person_id}`, label: t("fees.account.title") } : { href: `/w/${slug}/fees`, label: t("nav.myFees") };
  const summary: [string, number, boolean?][] = [
    [t("fees.amounts.total"), inv.total_minor],
    ...(inv.charges_minor ? ([[t("fees.amounts.extraCharges"), inv.charges_minor]] as [string, number][]) : []),
    ...(inv.credits_minor ? ([[t("fees.amounts.credits"), -inv.credits_minor]] as [string, number][]) : []),
    [t("fees.amounts.paid"), inv.paid_minor === 0 ? 0 : -inv.paid_minor],
    [t("fees.amounts.balance"), inv.balance_minor, true],
  ];

  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href={back.href} className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {back.label}
        </Link>
        <div className="flex flex-wrap gap-2">
          <PrintButton />
          {d.canRecordPayment && (
            <LinkButton href={`${base}/payments/new?student=${inv.person_id}&invoice=${inv.id}`}>
              <Banknote aria-hidden className="h-4 w-4" />
              {t("fees.invoice.recordPayment")}
            </LinkButton>
          )}
        </div>
      </div>

      <article aria-labelledby="invoice-title" className="rounded-2xl border border-line bg-card card-shadow p-4 sm:p-6 print:border-0 print:p-0">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4 print:border-black">
          <div className="min-w-0">
            <p className="break-words text-sm font-medium text-ink-muted print:text-black">{ctx.institution.name}</p>
            <h1 id="invoice-title" className="mt-0.5 break-words text-xl font-semibold tracking-tight text-ink sm:text-2xl">
              {t("fees.invoice.heading", { number: inv.number })}
            </h1>
            <p className="mt-1 break-words text-sm text-ink">{inv.description}</p>
          </div>
          <InvoiceStateBadge state={inv.state} overdue={inv.overdue_minor > 0} t={t} />
        </header>

        {isVoid && (
          <Alert tone="warning" className="mb-5" title={t("fees.invoice.voidTitle")}>
            {t("fees.invoice.voidBody")}
            {d.staff?.voidReason && <p className="mt-1 break-words">{t("fees.invoice.voidReason", { reason: d.staff.voidReason, name: d.staff.voidedBy ?? "—" })}</p>}
          </Alert>
        )}

        <dl className="mb-6 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 print:grid-cols-2">
          {(
            [
              [t("fees.learner"), inv.student_name],
              [t("fees.studentNumber"), inv.student_number],
              [t("fees.invoice.issuedOn"), fmtDate(inv.issued_on, locale)],
              [t("fees.invoice.nextDue"), inv.next_due ? fmtDate(inv.next_due, locale) : "—"],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-medium text-ink-muted print:text-black">{k}</dt>
              <dd className="mt-0.5 break-words text-ink">{v}</dd>
            </div>
          ))}
        </dl>

        <div className="space-y-6">
          <InvoiceLines lines={d.lines.map((l) => ({ kind: l.kind, description: l.description, amountMinor: l.amount_minor }))} currency={inv.currency} totalMinor={inv.total_minor} t={t} />

          {d.adjustments.length > 0 && (
            <table className="w-full border-collapse text-sm">
              <caption className={caption}>{t("fees.adjust.list")}</caption>
              <thead>
                <tr>
                  <th scope="col" className={cellTh}>
                    {t("fees.adjust.what")}
                  </th>
                  <th scope="col" className={`${cellTh} text-right`}>
                    {t("fees.lines.amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.adjustments.map((a) => (
                  <tr key={a.id}>
                    <td className={`${cellTd} break-words`}>
                      <span className="font-medium">{t(`fees.statement.kind.${a.kind}`)}</span> · {a.number}
                      <span className="block">{a.reason}</span>
                      <span className="block text-xs text-ink-muted">
                        {fmtDate(a.adjusted_on, locale)}
                        {a.by_name && <span className="no-print"> · {a.by_name}</span>}
                      </span>
                    </td>
                    <td className={`${cellTd} ${right}`}>{money(a.kind === "credit" ? -a.amount_minor : a.amount_minor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {d.payments.length > 0 && (
            <table className="w-full border-collapse text-sm">
              <caption className={caption}>{t("fees.pay.list")}</caption>
              <thead>
                <tr>
                  <th scope="col" className={cellTh}>
                    {t("fees.pay.receipt")}
                  </th>
                  <th scope="col" className={`${cellTh} text-right`}>
                    {t("fees.lines.amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.payments.map((p) => (
                  <tr key={p.id}>
                    <td className={`${cellTd} break-words`}>
                      <Link href={`${base}/receipts/${p.id}`} className="inline-flex min-h-11 items-center font-medium text-brand-800 hover:underline print:text-black">
                        {p.receipt_number}
                      </Link>
                      <span className="block text-xs text-ink-muted">
                        {fmtDate(p.received_on, locale)} · {t(`fees.method.${p.method}`)}
                      </span>
                      {p.reversal_number && (
                        <span className="block text-xs font-medium text-danger">
                          {t("fees.pay.reversed", { number: p.reversal_number, date: fmtDate(p.reversed_on, locale) })}
                          {p.reversal_reason && ` ${p.reversal_reason}`}
                        </span>
                      )}
                    </td>
                    <td className={`${cellTd} ${right}`}>
                      {p.reversal_number ? (
                        <>
                          <s className="text-ink-muted">{money(p.amount_minor)}</s>
                          <span className="block text-xs text-ink-muted">{t("fees.pay.notCounted")}</span>
                        </>
                      ) : (
                        money(-p.amount_minor)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {!isVoid && (
            <section aria-labelledby="inv-summary" className="rounded-lg bg-surface p-4 print:bg-white print:p-0">
              <h2 id="inv-summary" className="mb-2 text-sm font-semibold text-ink">
                {t("fees.invoice.summary")}
              </h2>
              <dl className="space-y-1 text-sm">
                {summary.map(([label, minor, strong]) => (
                  <div key={label} className={strong ? "flex justify-between gap-3 border-t border-line pt-2 text-base font-semibold" : "flex justify-between gap-3"}>
                    <dt>{label}</dt>
                    <dd>{money(minor)}</dd>
                  </div>
                ))}
                {inv.overdue_minor > 0 && (
                  <div className="flex justify-between gap-3 font-medium text-danger">
                    <dt>{t("fees.amounts.ofWhichOverdue")}</dt>
                    <dd>{money(inv.overdue_minor)}</dd>
                  </div>
                )}
              </dl>
            </section>
          )}

          <table className="w-full border-collapse text-sm">
            <caption className={caption}>{t("fees.schedule.title")}</caption>
            <thead>
              <tr>
                <th scope="col" className={cellTh}>
                  {t("fees.schedule.dueDate")}
                </th>
                <th scope="col" className={`${cellTh} text-right`}>
                  {t("fees.lines.amount")}
                </th>
                {!isVoid && (
                  <th scope="col" className={`${cellTh} text-right`}>
                    {t("fees.schedule.remaining")}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {!isVoid && d.extraDueMinor > 0 && (
                <tr>
                  <td className={cellTd}>{t("fees.schedule.extraDue")}</td>
                  <td className={`${cellTd} ${right}`}>—</td>
                  <td className={`${cellTd} ${right}`}>{money(d.extraDueMinor)}</td>
                </tr>
              )}
              {d.schedule.map((s) => (
                <tr key={s.dueDate}>
                  <td className={cellTd}>
                    {fmtDate(s.dueDate, locale)}
                    {!isVoid && s.overdue && <span className="block text-xs font-medium text-danger">{t("fees.state.overdue")}</span>}
                  </td>
                  <td className={`${cellTd} ${right}`}>{money(s.amountMinor)}</td>
                  {!isVoid && <td className={`${cellTd} ${right}`}>{s.remainingMinor === 0 ? t("fees.schedule.settled") : money(s.remainingMinor)}</td>}
                </tr>
              ))}
            </tbody>
          </table>

          {!isVoid && d.paymentInstructions && (
            <section aria-labelledby="inv-how">
              <h2 id="inv-how" className="text-sm font-semibold text-ink">
                {t("fees.invoice.howToPay")}
              </h2>
              <p className="mt-1 whitespace-pre-line break-words text-sm text-ink">{d.paymentInstructions}</p>
            </section>
          )}
        </div>
      </article>

      {d.staff && (
        <Card className="no-print mt-4">
          <CardHeader title={t("fees.invoice.staffOnly")} description={t("fees.invoice.staffOnlyHint")} />
          <dl className="space-y-3 p-4 text-sm sm:px-5">
            <div>
              <dt className="text-xs font-medium text-ink-muted">{t("fees.single.note")}</dt>
              <dd className="mt-0.5 whitespace-pre-line break-words text-ink">{d.staff.note ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-ink-muted">{t("fees.invoice.issuedBy")}</dt>
              <dd className="mt-0.5 break-words text-ink">{d.staff.issuedBy ?? "—"}</dd>
            </div>
            {inv.fee_plan_id && (
              <div>
                <dt className="text-xs font-medium text-ink-muted">{t("fees.plan.one")}</dt>
                <dd className="mt-0.5">
                  <Link href={`${base}/plans/${inv.fee_plan_id}`} className="inline-flex min-h-10 items-center text-brand-800 hover:underline">
                    {t("fees.invoice.openPlan")}
                  </Link>
                </dd>
              </div>
            )}
          </dl>
        </Card>
      )}

      {d.canManage && (
        <div className="no-print mt-4 grid items-start gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title={t("fees.adjust.title")} description={t("fees.adjust.intro")} />
            <div className="p-4 sm:p-5">
              {/* A saved adjustment changes the count, which mounts a fresh form with a new key. */}
              <AdjustForm key={d.adjustments.length} slug={slug} invoiceId={inv.id} currency={inv.currency} saved={d.adjustments.at(-1)?.number ?? null} />
            </div>
          </Card>
          <Card>
            <CardHeader title={t("fees.void.title")} description={t("fees.void.intro")} />
            <div className="p-4 sm:p-5">{inv.paid_minor > 0 ? <Alert tone="info">{t("fees.error.voidPaid")}</Alert> : <VoidForm slug={slug} invoiceId={inv.id} />}</div>
          </Card>
        </div>
      )}
    </>
  );
}
