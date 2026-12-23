// One closed reconciliation with its items. Read-only: closed ones are never edited.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { Alert, Card, CardHeader, DefList, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { getReconciliation } from "@/server/services/payments";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { PrintButton } from "../../../reports/print-button";
import { Money, fmtDate, fmtDateTime } from "../../payments/ui";

export async function generateMetadata() {
  return { title: (await getT())("payments.recon.title") };
}

export default async function ReconciliationDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  let r: Awaited<ReturnType<typeof getReconciliation>>;
  try {
    r = await getReconciliation(ctx, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  return (
    <>
      <PageHeader
        title={`${t("payments.recon.one")} ${r.number}`}
        description={`${ctx.institution.name} · ${r.campus_name ?? t("payments.recon.allCampuses")}`}
        back={{ href: `/w/${slug}/finance/reconciliation`, label: t("payments.recon.title") }}
        actions={
          <span className="print:hidden">
            <PrintButton />
          </span>
        }
      />
      <p className="mb-4 flex items-center gap-2 text-sm text-ink-muted">
        <Lock aria-hidden className="h-4 w-4 shrink-0" />
        {t("payments.recon.closedNote")}
      </p>
      {r.difference_minor === 0 ? (
        <Alert tone="success" className="mb-5" title={t("payments.recon.matches")} />
      ) : (
        <Alert tone="warning" className="mb-5" title={t("payments.recon.differenceOf", { amount: formatMoney(r.difference_minor, r.currency) })}>
          <p className="whitespace-pre-line break-words">{r.note}</p>
        </Alert>
      )}
      <Card className="mb-5 p-4 sm:p-5">
        <DefList
          items={[
            [t("payments.recon.expected"), formatMoney(r.expected_minor, r.currency)],
            [t("payments.recon.counted"), formatMoney(r.counted_minor, r.currency)],
            [t("payments.recon.difference"), formatMoney(r.difference_minor, r.currency)],
            [t("payments.field.method"), t(`payments.method.${r.method}`)],
            [t("payments.recon.period"), `${fmtDate(r.period_from, locale)} – ${fmtDate(r.period_to, locale)}`],
            [t("payments.recon.statementReference"), r.statement_reference],
            [t("payments.recon.closed"), `${r.closed_by_name} · ${fmtDateTime(r.closed_at, locale, ctx.institution.timezone)}`],
            ...(r.difference_minor === 0 && r.note ? ([[t("payments.field.note"), r.note]] as [string, string][]) : []),
          ]}
        />
      </Card>
      <Card>
        <CardHeader title={t("payments.recon.itemsCount", { n: r.items.length })} />
        <ul className="divide-y divide-line">
          {r.items.map((i) => (
            <li key={`${i.kind}-${i.id}`} className="flex items-start justify-between gap-3 px-4 py-3 text-sm sm:px-5">
              <div className="min-w-0">
                <Link href={`/w/${slug}/finance/receipts/${i.payment_id}`} className="inline-flex min-h-10 items-center font-medium text-brand-800 hover:underline">
                  {i.number}
                </Link>
                <p className="break-words">{i.kind === "reversal" ? t("payments.list.reversalOf", { number: i.receipt_number }) : `${i.learner_name} · ${i.student_number}`}</p>
                <p className="break-words text-xs text-ink-muted">{[fmtDate(i.date, locale), i.reference].filter(Boolean).join(" · ")}</p>
              </div>
              <Money minor={i.amount_minor} currency={r.currency} className={i.kind === "reversal" ? "text-danger" : undefined} />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
