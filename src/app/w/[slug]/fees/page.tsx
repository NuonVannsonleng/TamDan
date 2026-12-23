// Fees portal for a learner (themselves) and guardians whose link shows fees. Read-only: payments
// are made to the institution, never in TamDan.
import Link from "next/link";
import { CheckCircle2, CircleDashed, CircleX, EyeOff, FileText, Hourglass, ReceiptText, type LucideIcon } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, cx, type BadgeTone } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { feeLearners, portalFees } from "@/server/services/payments";
import { intlLocale } from "@/lib/i18n";
import { formatMoney, sumMinor, type InvoiceState } from "@/lib/money";
import { Denied, Money, PaymentStateBadge, firstParam, fmtDate } from "../finance/payments/ui";

export async function generateMetadata() {
  return { title: (await getT())("payments.portal.title") };
}

const STATE: Record<InvoiceState, { tone: BadgeTone; icon: LucideIcon }> = {
  paid: { tone: "ok", icon: CheckCircle2 },
  partly_paid: { tone: "navy", icon: Hourglass },
  unpaid: { tone: "warn", icon: CircleDashed },
  void: { tone: "neutral", icon: CircleX },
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
  const fees = await portalFees(ctx, selected.person_id);

  return (
    <>
      <PageHeader title={t("payments.portal.title")} description={t("payments.portal.intro")} />
      {learners.length > 1 && (
        <nav aria-label={t("payments.portal.switcher")} className="mb-5">
          <ul className="flex flex-wrap gap-2">
            {learners.map((l) => {
              const active = l.person_id === selected.person_id;
              return (
                <li key={l.person_id}>
                  <Link
                    href={`${base}/fees?learner=${l.person_id}`}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium",
                      active ? "border-brand-700 bg-brand-700 text-white" : "border-line bg-white text-ink hover:bg-surface-2",
                    )}
                  >
                    {l.display_name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      <Card className="mb-5">
        <CardHeader title={`${selected.display_name} · ${selected.student_number}`} description={t("payments.portal.owedHint")} />
        {fees.owed.length === 0 ? (
          <EmptyState icon={CheckCircle2} title={t("payments.portal.nothingOwed")} />
        ) : (
          <ul className="divide-y divide-line">
            {fees.owed.map((o) => (
              <li key={o.currency} className="space-y-2 px-4 py-4 sm:px-5">
                <p className="text-sm text-ink-muted">{t("payments.portal.owed")}</p>
                <p className="text-2xl font-semibold">
                  <Money minor={o.balanceMinor} currency={o.currency} />
                </p>
                {o.overdueMinor > 0 && <Alert tone="warning">{t("payments.portal.overdue", { amount: formatMoney(o.overdueMinor, o.currency) })}</Alert>}
                {o.next && <p className="text-sm">{t("payments.portal.next", { amount: formatMoney(o.next.amountMinor, o.currency), date: fmtDate(o.next.dueDate, locale) })}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mb-5">
        <CardHeader title={t("payments.portal.how")} description={t("payments.portal.howHint")} />
        <p className="whitespace-pre-line break-words p-4 text-sm sm:p-5">{fees.instructions || t("payments.portal.noInstructions")}</p>
      </Card>

      <Card className="mb-5">
        <CardHeader title={t("payments.portal.invoices")} />
        {fees.invoices.length === 0 ? (
          <EmptyState icon={FileText} title={t("payments.portal.noInvoices")} />
        ) : (
          <ul className="divide-y divide-line">
            {fees.invoices.map((i) => (
              <li key={i.id}>
                <Link href={`${base}/finance/invoices/${i.id}`} className="flex items-start justify-between gap-3 px-4 py-3 text-sm hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0">
                    <span className="block font-medium text-brand-800">{i.number}</span>
                    <span className="block break-words">{i.description}</span>
                    <span className="block text-xs text-ink-muted">
                      {t("payments.portal.issued", { date: fmtDate(i.issued_on, locale) })}
                      {i.next_due && ` · ${t("payments.field.due")} ${fmtDate(i.next_due, locale)}`}
                    </span>
                  </span>
                  <span className="shrink-0 space-y-1 text-right">
                    <Money minor={sumMinor([i.total_minor, i.charges_minor, -i.credits_minor])} currency={i.currency} className="block font-semibold" />
                    <Badge tone={STATE[i.state].tone} icon={STATE[i.state].icon}>
                      {t(`payments.invoiceState.${i.state}`)}
                    </Badge>
                    {i.state === "partly_paid" && (
                      <span className="block text-xs">
                        {t("payments.field.balance")} <Money minor={i.balance_minor} currency={i.currency} />
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title={t("payments.portal.receipts")} />
        {fees.receipts.length === 0 ? (
          <EmptyState icon={ReceiptText} title={t("payments.portal.noReceipts")} />
        ) : (
          <ul className="divide-y divide-line">
            {fees.receipts.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/finance/receipts/${r.id}`} className="flex items-start justify-between gap-3 px-4 py-3 text-sm hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0">
                    <span className="block font-medium text-brand-800">{r.receipt_number}</span>
                    <span className="block text-xs text-ink-muted">{fmtDate(r.received_on, locale)}</span>
                    {r.reversal_number && (
                      <span className="block text-xs text-danger">{t("payments.receipt.reversedOn", { number: r.reversal_number, date: fmtDate(r.reversed_on, locale) })}</span>
                    )}
                  </span>
                  <span className="shrink-0 space-y-1 text-right">
                    <Money minor={r.amount_minor} currency={r.currency} className="block font-semibold" />
                    <PaymentStateBadge reversed={!!r.reversal_number} t={t} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
