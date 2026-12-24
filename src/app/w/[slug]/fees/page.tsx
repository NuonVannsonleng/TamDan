// Fees portal for a learner (themselves) and guardians whose link shows fees. Paying by KHQR sends
// the money straight to the institution; TamDan never holds it.
import Link from "next/link";
import { AlertTriangle, CalendarClock, Check, CheckCircle2, CircleDashed, CircleX, EyeOff, FileText, Hourglass, Landmark, QrCode, ReceiptText, Undo2, type LucideIcon } from "lucide-react";
import { Avatar, Card, CardHeader, EmptyState, LinkButton, PageHeader, cx } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { feeLearners, portalFees } from "@/server/services/payments";
import { payable } from "@/server/services/online-payments";
import { intlLocale } from "@/lib/i18n";
import { formatMoney, sumMinor, type InvoiceState } from "@/lib/money";
import { MARK_D, MARK_HEIGHT, MARK_T, MARK_WIDTH } from "@/lib/logo";
import { LearnerSwitch } from "../learner-switch";
import { Denied, Money, firstParam, fmtDate } from "../finance/payments/ui";

export async function generateMetadata() {
  return { title: (await getT())("payments.portal.title") };
}

const STATE: Record<InvoiceState, { circle: string; text: string; icon: LucideIcon }> = {
  paid: { circle: "bg-ok-50 text-ok", text: "text-ok", icon: CheckCircle2 },
  partly_paid: { circle: "bg-brand-50 text-brand-800", text: "text-ink", icon: Hourglass },
  unpaid: { circle: "bg-warn-50 text-warn", text: "text-warn", icon: CircleDashed },
  void: { circle: "bg-surface-2 text-ink-muted", text: "text-ink-muted", icon: CircleX },
};

type SP = Record<string, string | string[] | undefined>;

export default async function FeesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees")) return <Denied title={t("payments.portal.title")} moduleOn={false} t={t} />;

  const learners = await feeLearners(ctx);
  if (!learners.length)
    return (
      <>
        <PageHeader title={t("payments.portal.title")} />
        <Card>
          <EmptyState icon={EyeOff} title={t("payments.portal.none")} body={t(ctx.guardianOf.length ? "payments.portal.notShared" : "payments.portal.noneBody")} />
        </Card>
      </>
    );

  const base = `/w/${slug}`;
  // An unknown or unlinked id falls back to the first permitted learner; it is never looked up.
  const selected = learners.find((l) => l.person_id === firstParam(sp.learner)) ?? learners[0];
  const [fees, pay] = await Promise.all([portalFees(ctx, selected.person_id), payable(ctx, selected.person_id)]);

  const invoices = fees.invoices.filter((i) => i.state !== "void");
  const canPay = pay.invoices.length > 0;
  const shortcuts = [
    { href: "#invoices", icon: FileText, text: t("payments.portal.invoices") },
    { href: "#receipts", icon: ReceiptText, text: t("payments.portal.receipts") },
    { href: "#how", icon: Landmark, text: t("payments.portal.how") },
  ];

  return (
    <>
      <PageHeader title={t("payments.portal.title")} />
      <LearnerSwitch label={t("payments.portal.switcher")} learners={learners} selected={selected.person_id} href={(id) => `${base}/fees?learner=${id}`} />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
        <div className="space-y-5">
          <section aria-labelledby="balance-h" className="relative overflow-hidden rounded-3xl bg-linear-150 from-navy-700 to-navy-900 text-white card-shadow dark:ring-1 dark:ring-line">
            <svg aria-hidden viewBox={`0 0 ${MARK_WIDTH} ${MARK_HEIGHT}`} className="pointer-events-none absolute -right-8 -top-8 h-52 w-auto fill-white opacity-[0.06]">
              <path d={MARK_T} />
              <path d={MARK_D} />
            </svg>
            <div className="relative space-y-5 p-5 sm:p-6">
              <h2 id="balance-h" className="flex items-center gap-3 font-medium">
                <Avatar name={selected.display_name} />
                <span className="min-w-0">
                  <span className="block break-words">{selected.display_name}</span>
                  <span className="block text-sm font-normal text-white/75">{selected.student_number}</span>
                </span>
              </h2>
              {fees.owed.length === 0 ? (
                <p className="flex items-center gap-3 text-2xl font-bold">
                  <CheckCircle2 aria-hidden className="h-8 w-8 text-cyan" />
                  {t("payments.portal.nothingOwed")}
                </p>
              ) : (
                fees.owed.map((o) => {
                  const mine = invoices.filter((i) => i.currency === o.currency);
                  const total = sumMinor(mine.flatMap((i) => [i.total_minor, i.charges_minor, -i.credits_minor]));
                  const paid = sumMinor(mine.map((i) => i.paid_minor));
                  return (
                    <div key={o.currency}>
                      <p className="text-sm text-white/75">{t("payments.portal.owed")}</p>
                      <p className="text-4xl font-bold tracking-tight">
                        <Money minor={o.balanceMinor} currency={o.currency} />
                      </p>
                      {total > 0 && (
                        <>
                          <div aria-hidden className="mt-3 h-2 overflow-hidden rounded-full bg-white/15">
                            <div className="bar-fill h-full rounded-full bg-cyan" style={{ width: `${Math.min(100, (paid / total) * 100)}%` }} />
                          </div>
                          <p className="mt-1.5 text-sm text-white/75">{t("payments.portal.paidOf", { paid: formatMoney(paid, o.currency), total: formatMoney(total, o.currency) })}</p>
                        </>
                      )}
                      {o.overdueMinor > 0 && (
                        <p className="mt-3 flex items-center gap-2 rounded-xl bg-warn-50 px-3 py-2 text-sm font-medium text-warn">
                          <AlertTriangle aria-hidden className="h-4 w-4 shrink-0" />
                          {t("payments.portal.overdue", { amount: formatMoney(o.overdueMinor, o.currency) })}
                        </p>
                      )}
                      {o.next && (
                        <p className="mt-3 flex items-center gap-2 text-sm">
                          <CalendarClock aria-hidden className="h-4 w-4 shrink-0" />
                          {t("payments.portal.next", { amount: formatMoney(o.next.amountMinor, o.currency), date: fmtDate(o.next.dueDate, locale) })}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
              {canPay && (
                <div>
                  <LinkButton href={`${base}/fees/pay?learner=${selected.person_id}`} variant="accent" size="lg" className="min-h-13 w-full">
                    <QrCode aria-hidden className="h-5 w-5" />
                    {t("khqr.payNow")}
                  </LinkButton>
                  <p className="mt-2 text-sm text-white/75">{t("khqr.payHint")}</p>
                </div>
              )}
            </div>
            <ul className="relative grid grid-cols-3 gap-px bg-white/15 lg:hidden">
              {shortcuts.map((x) => (
                <li key={x.href}>
                  <a href={x.href} className="flex h-full flex-col items-center gap-1.5 bg-navy-900 px-1 py-3 text-center text-xs font-medium hover:bg-navy-800">
                    <x.icon aria-hidden className="h-5 w-5 text-cyan" />
                    {x.text}
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <Card id="how" className="scroll-mt-24">
            <CardHeader title={t("payments.portal.how")} description={t(canPay ? "khqr.payOther" : "payments.portal.howHint")} />
            <p className="whitespace-pre-line break-words p-4 text-sm sm:p-5">{fees.instructions || t("payments.portal.noInstructions")}</p>
          </Card>
        </div>

        <div className="space-y-5">
          <Card id="invoices" className="scroll-mt-24">
            <CardHeader title={t("payments.portal.invoices")} />
            {fees.invoices.length === 0 ? (
              <EmptyState icon={FileText} title={t("payments.portal.noInvoices")} />
            ) : (
              <ul className="divide-y divide-line">
                {fees.invoices.map((i) => {
                  const s = STATE[i.state];
                  return (
                    <li key={i.id}>
                      <Link href={`${base}/finance/invoices/${i.id}`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-surface-2 sm:px-5">
                        <span className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-full", s.circle)}>
                          <s.icon aria-hidden className="h-5 w-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-medium text-ink">{i.description}</span>
                          <span className="block text-xs text-ink-muted">
                            {i.number}
                            {i.next_due && `, ${t("khqr.pay.dueOn", { date: fmtDate(i.next_due, locale) })}`}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <Money minor={sumMinor([i.total_minor, i.charges_minor, -i.credits_minor])} currency={i.currency} className="block font-semibold" />
                          <span className={cx("block text-xs font-medium", s.text)}>
                            {i.state === "partly_paid" ? t("payments.portal.left", { amount: formatMoney(i.balance_minor, i.currency) }) : t(`payments.invoiceState.${i.state}`)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card id="receipts" className="scroll-mt-24">
            <CardHeader title={t("payments.portal.receipts")} />
            {fees.receipts.length === 0 ? (
              <EmptyState icon={ReceiptText} title={t("payments.portal.noReceipts")} />
            ) : (
              <ul className="divide-y divide-line">
                {fees.receipts.map((r) => (
                  <li key={r.id}>
                    <Link href={`${base}/finance/receipts/${r.id}`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-surface-2 sm:px-5">
                      <span className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-full", r.reversal_number ? "bg-danger-50 text-danger" : "bg-ok-50 text-ok")}>
                        {r.reversal_number ? <Undo2 aria-hidden className="h-5 w-5" /> : <Check aria-hidden className="h-5 w-5" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-ink">{fmtDate(r.received_on, locale)}</span>
                        <span className="block text-xs text-ink-muted">{r.receipt_number}</span>
                        {r.reversal_number && (
                          <span className="block text-xs text-danger">{t("payments.receipt.reversedOn", { number: r.reversal_number, date: fmtDate(r.reversed_on, locale) })}</span>
                        )}
                      </span>
                      <span className="shrink-0 text-right">
                        <Money minor={r.amount_minor} currency={r.currency} className={cx("block font-semibold", r.reversal_number && "line-through")} />
                        <span className={cx("block text-xs font-medium", r.reversal_number ? "text-danger" : "text-ok")}>{t(r.reversal_number ? "payments.state.reversed" : "payments.state.active")}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
