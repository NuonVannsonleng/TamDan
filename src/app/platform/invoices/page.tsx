import Link from "next/link";
import { ReceiptText } from "lucide-react";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { fmtDay, InvoiceBadge, invoicePlanName } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { INVOICE_FILTERS, operatorInvoices, type InvoiceFilter } from "@/server/services/platform-billing";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { ListFilters, Pager } from "../list-nav";

export default async function OperatorInvoices({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string; page?: string }> }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  const t = await getT();
  const lang = await getLocale();
  const locale = intlLocale(lang);
  const filter: InvoiceFilter = INVOICE_FILTERS.find((f) => f === sp.filter) ?? "open";
  const q = sp.q ?? "";
  const list = await operatorInvoices(user, { q, filter, page: Number(sp.page) || 1 });
  return (
    <>
      <PageHeader title={t("platform.tab.invoices")} description={t("platform.invoicesHint")} />
      <ListFilters path="/platform/invoices" q={q} filter={filter} filters={INVOICE_FILTERS} labelPrefix="platform.invoiceFilter" searchLabel={t("platform.searchInvoices")} t={t} />
      <Card>
        {list.rows.length === 0 ? (
          <EmptyState icon={ReceiptText} title={t("platform.noInvoices")} />
        ) : (
          <Table caption={t("platform.tab.invoices")}>
            <thead>
              <tr>
                <Th>{t("subscription.invoice.number")}</Th>
                <Th>{t("subscription.invoice.billedTo")}</Th>
                <Th>{t("subscription.invoice.dueOn")}</Th>
                <Th className="text-right">{t("subscription.invoice.left")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((v) => (
                <tr key={v.id}>
                  <Td>
                    <Link href={`/platform/invoices/${v.id}`} className="inline-flex min-h-8 items-center text-brand-700 underline">
                      {v.number}
                    </Link>
                  </Td>
                  <Td>
                    {v.billed_to}
                    <p className="text-xs text-ink-muted">{invoicePlanName(v, lang)}</p>
                  </Td>
                  <Td className="whitespace-nowrap">{fmtDay(v.due_on, locale)}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{formatMoney(v.status === "void" ? 0 : v.amount_minor - v.settled_minor, v.currency)}</Td>
                  <Td>
                    {/* "Overdue" is decided in each institution's own time zone. */}
                    <InvoiceBadge invoice={v} today={v.overdue ? "9999-12-31" : v.issued_on} t={t} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Pager path="/platform/invoices" q={q} filter={filter} page={list.page} pageSize={list.pageSize} total={list.total} t={t} />
    </>
  );
}
