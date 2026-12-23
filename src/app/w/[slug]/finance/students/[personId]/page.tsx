// A learner's account for finance staff: billing details only, never the student record.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Banknote, FilePlus2, FileText } from "lucide-react";
import { Card, CardHeader, DefList, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getLearnerAccount, listScholarships, type StatementEntry } from "@/server/services/fees";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../../reports/print-button";
import { Denied, InvoiceStateBadge, Money, fmtDate, scholarshipValueText } from "../../invoices/ui";
import { AwardList } from "../../scholarships/award-list";
import { AwardForm } from "../../scholarships/client";

export async function generateMetadata() {
  return { title: (await getT())("fees.account.title") };
}

export default async function LearnerAccountPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("fees.account.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  let a: Awaited<ReturnType<typeof getLearnerAccount>>;
  try {
    a = await getLearnerAccount(ctx, personId);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const base = `/w/${slug}/finance`;
  const s = a.student;
  const owes = a.invoices.some((i) => i.balance_minor > 0);
  const scholarships = a.canManage ? (await listScholarships(ctx)).filter((x) => !x.archived_at) : [];
  const entryHref = (e: StatementEntry) => (e.invoiceId ? `${base}/invoices/${e.invoiceId}` : `${base}/receipts/${e.paymentId}`);

  return (
    <>
      <PageHeader
        title={s.display_name}
        description={t("fees.account.intro")}
        back={{ href: base, label: t("fees.overview.title") }}
        actions={
          <span className="no-print flex flex-wrap gap-2">
            <PrintButton />
            {a.canManage && (
              <LinkButton href={`${base}/invoices/new?student=${personId}`} variant="secondary">
                <FilePlus2 aria-hidden className="h-4 w-4" />
                {t("fees.invoices.new")}
              </LinkButton>
            )}
            {owes && can(ctx, "payments.record") && (
              <LinkButton href={`${base}/payments/new?student=${personId}`}>
                <Banknote aria-hidden className="h-4 w-4" />
                {t("fees.invoice.recordPayment")}
              </LinkButton>
            )}
          </span>
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-2 print:grid-cols-2">
        <Card>
          <CardHeader title={t("fees.account.billingDetails")} />
          <div className="p-4 sm:p-5">
            <DefList
              items={[
                [t("fees.studentNumber"), s.student_number],
                [t("fees.account.localName"), s.local_name ? <span lang="km">{s.local_name}</span> : null],
                [t("fees.account.campus"), s.campus_name],
                [t("common.status"), t(`fees.studentStatus.${s.status}`)],
              ]}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title={t("fees.account.balances")} description={a.statement.length > 1 ? t("fees.perCurrency") : undefined} />
          {a.statement.length === 0 ? (
            <p className="p-4 text-sm text-ink-muted sm:px-5">{t("fees.account.noInvoices")}</p>
          ) : (
            <dl className="divide-y divide-line">
              {a.statement.map((c) => (
                <div key={c.currency} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 sm:px-5">
                  <dt className="text-sm text-ink-muted">{c.currency}</dt>
                  <dd className="text-right">
                    <Money minor={c.balanceMinor} currency={c.currency} className="text-lg font-semibold text-ink" />
                    {c.overdueMinor > 0 && (
                      <span className="block text-sm font-medium text-danger">
                        {t("fees.amounts.ofWhichOverdue")}: <Money minor={c.overdueMinor} currency={c.currency} />
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title={t("fees.invoices.title")} />
        {a.invoices.length === 0 ? (
          <EmptyState icon={FileText} title={t("fees.account.noInvoices")} />
        ) : (
          <ul className="divide-y divide-line">
            {a.invoices.map((i) => (
              <li key={i.id}>
                <Link href={`${base}/invoices/${i.id}`} className="flex min-h-11 flex-wrap items-start justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0 flex-1 basis-44">
                    <span className="block font-medium text-ink">{i.number}</span>
                    <span className="block break-words text-sm text-ink-muted">{i.description}</span>
                    <span className="block text-xs text-ink-muted">
                      {fmtDate(i.issued_on, locale)}
                      {i.next_due && ` · ${t("fees.invoice.nextDue")}: ${fmtDate(i.next_due, locale)}`}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <Money minor={i.balance_minor} currency={i.currency} className="font-semibold text-ink" />
                    <InvoiceStateBadge state={i.state} overdue={i.overdue_minor > 0} t={t} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {a.statement.map((c) => (
        <Card key={c.currency} className="mt-4">
          <CardHeader title={t("fees.statement.title", { currency: c.currency })} description={t("fees.statement.intro")} />
          <ul className="divide-y divide-line sm:hidden print:hidden">
            {c.entries.map((e, n) => (
              <li key={n}>
                <Link href={entryHref(e)} className="flex min-h-11 items-start justify-between gap-2 px-4 py-3 text-sm hover:bg-surface-2">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{t(`fees.statement.kind.${e.kind}`)}</span>
                    <span className="block break-words text-xs text-ink-muted">
                      {fmtDate(e.date, locale)} · {e.number}
                      {e.reference && ` → ${e.reference}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <Money minor={e.amountMinor} currency={c.currency} />
                    <span className="block text-xs text-ink-muted">
                      {t("fees.amounts.balance")}: <Money minor={e.balanceMinor} currency={c.currency} />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block print:block">
            <Table caption={t("fees.statement.title", { currency: c.currency })}>
              <thead>
                <tr>
                  <Th>{t("common.date")}</Th>
                  <Th>{t("fees.statement.what")}</Th>
                  <Th>{t("fees.statement.document")}</Th>
                  <Th className="text-right">{t("fees.lines.amount")}</Th>
                  <Th className="text-right">{t("fees.amounts.balance")}</Th>
                </tr>
              </thead>
              <tbody>
                {c.entries.map((e, n) => (
                  <tr key={n}>
                    <Td className="whitespace-nowrap">{fmtDate(e.date, locale)}</Td>
                    <Td>{t(`fees.statement.kind.${e.kind}`)}</Td>
                    <Td>
                      <Link href={entryHref(e)} className="text-brand-800 hover:underline">
                        {e.number}
                      </Link>
                      {e.reference && <span className="text-ink-muted"> → {e.reference}</span>}
                    </Td>
                    <Td className="text-right">
                      <Money minor={e.amountMinor} currency={c.currency} />
                    </Td>
                    <Td className="text-right">
                      <Money minor={e.balanceMinor} currency={c.currency} className="font-medium" />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </Card>
      ))}

      <Card className="no-print mt-4">
        <CardHeader title={t("fees.scholarship.title")} description={t("fees.scholarship.awardIntro")} />
        {a.awards.length === 0 ? (
          <p className="px-4 py-3 text-sm text-ink-muted sm:px-5">{t("fees.scholarship.noAwards")}</p>
        ) : (
          <AwardList awards={a.awards} slug={slug} today={ctx.today} canManage={a.canManage} t={t} locale={locale} />
        )}
        {scholarships.length > 0 && (
          <details className="border-t border-line">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium sm:px-5">{t("fees.scholarship.awardTitle")}</summary>
            <div className="p-4 pt-2 sm:px-5">
              <AwardForm slug={slug} today={ctx.today} personId={personId} scholarships={scholarships.map((x) => ({ value: x.id, label: `${x.name} (${scholarshipValueText(x)})` }))} />
            </div>
          </details>
        )}
      </Card>
    </>
  );
}
