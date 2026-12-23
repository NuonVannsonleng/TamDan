import Link from "next/link";
import { FilePlus2, FileText } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader, Table, Td, Th, buttonClass, cx } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { INVOICE_FILTERS, listInvoices, type InvoiceFilter } from "@/server/services/fees";
import { intlLocale } from "@/lib/i18n";
import { Denied, InvoiceStateBadge, Money, firstParam, fmtDate } from "./ui";

export async function generateMetadata() {
  return { title: (await getT())("fees.invoices.title") };
}

type SP = Record<string, string | string[] | undefined>;
const isUuid = (s: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);

export default async function InvoicesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/finance`;
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("fees.invoices.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;

  const filterParam = firstParam(sp.filter);
  const filter: InvoiceFilter = (INVOICE_FILTERS as readonly string[]).includes(filterParam) ? (filterParam as InvoiceFilter) : "open";
  const q = firstParam(sp.q).slice(0, 100);
  const planId = isUuid(firstParam(sp.plan)) ? firstParam(sp.plan) : "";
  const data = await listInvoices(ctx, { filter, q, planId: planId || undefined, page: Number(firstParam(sp.page)) || 1 });
  const href = (over: Record<string, string>) => {
    const p = new URLSearchParams(Object.entries({ filter, q, plan: planId, ...over }).filter(([, v]) => v !== ""));
    return `${base}/invoices?${p}`;
  };

  return (
    <>
      <PageHeader
        title={t("fees.invoices.title")}
        description={t("fees.invoices.intro")}
        actions={
          can(ctx, "fees.manage") ? (
            <LinkButton href={`${base}/invoices/new`}>
              <FilePlus2 aria-hidden className="h-4 w-4" />
              {t("fees.invoices.new")}
            </LinkButton>
          ) : undefined
        }
      />
      <Card>
        <form method="get" role="search" className="flex flex-wrap items-end gap-2 border-b border-line p-4 sm:px-5">
          <input type="hidden" name="filter" value={filter} />
          {planId && <input type="hidden" name="plan" value={planId} />}
          <div className="min-w-0 flex-1 basis-56">
            <label htmlFor="inv-q" className="mb-1 block text-sm font-medium text-ink">
              {t("fees.invoices.search")}
            </label>
            <input id="inv-q" name="q" type="search" defaultValue={q} maxLength={100} className={inputClass} />
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {t("common.search")}
          </button>
          {(q || planId) && (
            <Link href={`${base}/invoices?filter=${filter}`} className={buttonClass("ghost")}>
              {t("common.clearFilters")}
            </Link>
          )}
        </form>
        <nav aria-label={t("fees.invoices.filter")} className="flex flex-wrap gap-2 border-b border-line px-4 py-3 sm:px-5">
          {INVOICE_FILTERS.map((f) => (
            <Link
              key={f}
              href={href({ filter: f })}
              aria-current={filter === f ? "page" : undefined}
              className={cx("inline-flex min-h-10 items-center rounded-full border px-3 text-sm", filter === f ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2")}
            >
              {t(`fees.filter.${f}`)}
            </Link>
          ))}
        </nav>
        {planId && <p className="border-b border-line px-4 py-2 text-sm text-ink-muted sm:px-5">{t("fees.invoices.onePlan")}</p>}
        {data.rows.length === 0 ? (
          <EmptyState icon={FileText} title={t("fees.invoices.empty")} body={t("fees.invoices.emptyBody")} />
        ) : (
          <>
            <ul className="divide-y divide-line sm:hidden">
              {data.rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/invoices/${r.id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block break-words font-medium text-ink">{r.student_name}</span>
                        <span className="block text-xs text-ink-muted">
                          {r.number} · {fmtDate(r.issued_on, locale)}
                        </span>
                        <span className="block break-words text-xs text-ink-muted">{r.description}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1 text-sm">
                        <Money minor={r.balance_minor} currency={r.currency} className="font-semibold" />
                        <InvoiceStateBadge state={r.state} overdue={r.overdue_minor > 0} t={t} />
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
              <Table caption={t("fees.invoices.title")}>
                <thead>
                  <tr>
                    <Th>{t("fees.invoice.number")}</Th>
                    <Th>{t("fees.learner")}</Th>
                    <Th>{t("fees.invoice.issuedOn")}</Th>
                    <Th className="text-right">{t("fees.amounts.total")}</Th>
                    <Th className="text-right">{t("fees.amounts.balance")}</Th>
                    <Th>{t("common.status")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id} className="hover:bg-surface">
                      <Td className="whitespace-nowrap">
                        <Link href={`${base}/invoices/${r.id}`} className="font-medium text-brand-800 hover:underline">
                          {r.number}
                        </Link>
                      </Td>
                      <Td>
                        <Link href={`${base}/students/${r.person_id}`} className="text-ink hover:underline">
                          {r.student_name}
                        </Link>
                        <p className="text-xs text-ink-muted">
                          {r.student_number} · {r.description}
                        </p>
                      </Td>
                      <Td className="whitespace-nowrap">{fmtDate(r.issued_on, locale)}</Td>
                      <Td className="text-right">
                        <Money minor={r.total_minor} currency={r.currency} />
                      </Td>
                      <Td className="text-right">
                        <Money minor={r.balance_minor} currency={r.currency} className="font-semibold" />
                      </Td>
                      <Td>
                        <InvoiceStateBadge state={r.state} overdue={r.overdue_minor > 0} t={t} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
        {data.pages > 1 && (
          <nav aria-label={t("fees.invoices.pages")} className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm">
            {data.page > 1 ? (
              <Link href={href({ page: String(data.page - 1) })} className={buttonClass("secondary")}>
                {t("common.previous")}
              </Link>
            ) : (
              <span />
            )}
            <span>{t("fees.invoices.pageOf", { page: data.page, pages: data.pages, count: data.total })}</span>
            {data.page < data.pages ? (
              <Link href={href({ page: String(data.page + 1) })} className={buttonClass("secondary")}>
                {t("common.next")}
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </Card>
    </>
  );
}
