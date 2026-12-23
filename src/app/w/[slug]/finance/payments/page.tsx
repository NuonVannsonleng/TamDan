// Payments received, with reversals shown next to them, totals per currency and method, and an export.
import { Fragment } from "react";
import Link from "next/link";
import { Download, Plus, ReceiptText, Scale, SlidersHorizontal, QrCode } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { PAYMENT_METHODS, PAYMENTS_PAGE, listPayments } from "@/server/services/payments";
import { reviewCount } from "@/server/services/online-payments";
import { intlLocale } from "@/lib/i18n";
import { sumMinor } from "@/lib/money";
import { Denied, FilterField, Money, Pager, PaymentStateBadge, firstParam, fmtDate } from "./ui";

export async function generateMetadata() {
  return { title: (await getT())("payments.list.title") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function PaymentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("payments.list.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;

  const base = `/w/${slug}/finance`;
  const filters = {
    from: firstParam(sp.from) || `${ctx.today.slice(0, 8)}01`,
    to: firstParam(sp.to) || ctx.today,
    method: firstParam(sp.method),
    state: firstParam(sp.state),
    q: firstParam(sp.q),
  };
  const page = Math.max(Number.parseInt(firstParam(sp.page), 10) || 1, 1);
  let data: Awaited<ReturnType<typeof listPayments>> | null = null;
  try {
    data = await listPayments(ctx, { ...filters, page });
  } catch (e) {
    if (!(e instanceof AppError && e.code === "validation")) throw e;
  }
  const query = (extra: Record<string, string> = {}) => new URLSearchParams(Object.entries({ ...filters, ...extra }).filter(([, v]) => v !== "")).toString();
  const toCheck = await reviewCount(ctx);
  const currencies = [...new Set((data?.totals ?? []).map((x) => x.currency))];

  return (
    <>
      <PageHeader
        title={t("payments.list.title")}
        description={t("payments.list.intro")}
        actions={
          <>
            <LinkButton href={`${base}/online?show=all`} variant="secondary">
              <QrCode aria-hidden className="h-4 w-4" />
              {t("khqr.list.title")}
            </LinkButton>
            {can(ctx, "payments.reconcile") && (
              <LinkButton href={`${base}/reconciliation`} variant="secondary">
                <Scale aria-hidden className="h-4 w-4" />
                {t("payments.recon.title")}
              </LinkButton>
            )}
            {can(ctx, "payments.record") && (
              <LinkButton href={`${base}/payments/new`}>
                <Plus aria-hidden className="h-4 w-4" />
                {t("payments.new.title")}
              </LinkButton>
            )}
          </>
        }
      />

      {toCheck > 0 && (
        <Alert tone="warning" className="mb-5" title={t("khqr.list.alert", { count: toCheck })}>
          <Link href={`${base}/online`} className="inline-flex min-h-11 items-center font-semibold underline">
            {t("khqr.list.alertLink")}
          </Link>
        </Alert>
      )}
      <Card className="mb-5">
        <form method="get" className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink sm:col-span-2 lg:col-span-5">
            <SlidersHorizontal aria-hidden className="h-4 w-4" />
            {t("payments.list.filters")}
          </h2>
          <FilterField id="f-from" label={t("payments.list.from")}>
            <input id="f-from" name="from" type="date" required defaultValue={filters.from} className={inputClass} />
          </FilterField>
          <FilterField id="f-to" label={t("payments.list.to")}>
            <input id="f-to" name="to" type="date" required defaultValue={filters.to} className={inputClass} />
          </FilterField>
          <FilterField id="f-method" label={t("payments.field.method")}>
            <select id="f-method" name="method" defaultValue={filters.method} className={inputClass}>
              <option value="">{t("payments.list.allMethods")}</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`payments.method.${m}`)}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField id="f-state" label={t("common.status")}>
            <select id="f-state" name="state" defaultValue={filters.state} className={inputClass}>
              <option value="">{t("common.all")}</option>
              <option value="active">{t("payments.state.active")}</option>
              <option value="reversed">{t("payments.state.reversed")}</option>
            </select>
          </FilterField>
          <FilterField id="f-q" label={t("payments.list.search")}>
            <input id="f-q" name="q" type="search" defaultValue={filters.q} maxLength={100} className={inputClass} />
          </FilterField>
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-5">
            <button type="submit" className={buttonClass("primary")}>
              {t("common.filter")}
            </button>
            <Link href={`${base}/payments`} className={buttonClass("ghost")}>
              {t("common.clearFilters")}
            </Link>
          </div>
        </form>
      </Card>

      {!data ? (
        <Alert tone="error">{t("payments.list.badFilters")}</Alert>
      ) : data.total === 0 ? (
        <Card>
          <EmptyState icon={ReceiptText} title={t("payments.list.empty")} body={t("payments.list.emptyBody")} />
        </Card>
      ) : (
        <>
          <Card className="mb-5">
            <CardHeader title={t("payments.list.totals")} description={t("payments.list.totalsHint")} />
            <div className="divide-y divide-line">
              {currencies.map((currency) => {
                const rows = data.totals.filter((x) => x.currency === currency);
                const received = sumMinor(rows.map((r) => r.received_minor));
                const reversed = sumMinor(rows.map((r) => r.reversed_minor));
                return (
                  <section key={currency} aria-label={t("payments.list.totalsFor", { currency })} className="px-4 py-3 sm:px-5">
                    <h3 className="text-sm font-semibold text-ink">{currency}</h3>
                    <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
                      <div>
                        <dt className="text-ink-muted">{t("payments.list.received")}</dt>
                        <dd className="text-lg font-semibold">
                          <Money minor={received} currency={currency} />
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">{t("payments.list.reversed")}</dt>
                        <dd className="text-lg font-semibold">
                          <Money minor={-reversed} currency={currency} />
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">{t("payments.list.net")}</dt>
                        <dd className="text-lg font-semibold">
                          <Money minor={sumMinor([received, -reversed])} currency={currency} />
                        </dd>
                      </div>
                    </dl>
                    <ul className="mt-3 space-y-1 border-t border-line pt-2 text-sm">
                      {rows.map((r) => (
                        <li key={r.method} className="flex flex-wrap justify-between gap-x-4">
                          <span>
                            {t(`payments.method.${r.method}`)} <span className="text-ink-muted">({t("payments.list.count", { n: r.payments })})</span>
                          </span>
                          <span className="text-right">
                            <Money minor={r.received_minor} currency={currency} />
                            {r.reversals > 0 && (
                              <span className="block text-ink-muted">
                                {t("payments.list.reversedCount", { n: r.reversals })} <Money minor={-r.reversed_minor} currency={currency} />
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          </Card>

          <Card>
            <CardHeader
              title={t("payments.list.heading", { n: data.total })}
              description={t("payments.list.exportHint")}
              actions={
                // A plain link: the browser downloads the file.
                <a href={`/api/w/${slug}/payments/export?${query()}`} className={buttonClass("secondary")} download>
                  <Download aria-hidden className="h-4 w-4" />
                  {t("payments.list.export")}
                </a>
              }
            />
            <ul className="divide-y divide-line md:hidden">
              {data.rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/receipts/${r.id}`} className="block px-4 py-3 hover:bg-surface-2">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block break-words font-medium text-brand-800">{r.receipt_number}</span>
                        <span className="block break-words text-sm">
                          {r.learner_name} · {r.student_number}
                        </span>
                        <span className="block text-xs text-ink-muted">
                          {fmtDate(r.received_on, locale)} · {t(`payments.method.${r.method}`)}
                        </span>
                      </span>
                      <span className="shrink-0 space-y-1 text-right">
                        <Money minor={r.amount_minor} currency={r.currency} className="block font-semibold" />
                        <PaymentStateBadge reversed={!!r.reversal_number} t={t} />
                      </span>
                    </span>
                    {r.reversal_number && (
                      <span className="mt-2 flex justify-between gap-2 border-l-2 border-danger pl-2 text-sm text-danger">
                        <span>
                          {r.reversal_number} · {fmtDate(r.reversed_on, locale)}
                        </span>
                        <Money minor={-r.amount_minor} currency={r.currency} />
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table caption={t("payments.list.title")}>
                <thead>
                  <tr>
                    <Th>{t("payments.field.receipt")}</Th>
                    <Th>{t("payments.field.receivedOn")}</Th>
                    <Th>{t("payments.field.learner")}</Th>
                    <Th>{t("payments.field.method")}</Th>
                    <Th className="text-right">{t("payments.field.amount")}</Th>
                    <Th>{t("common.status")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <Fragment key={r.id}>
                      <tr>
                        <Td>
                          <Link href={`${base}/receipts/${r.id}`} className="font-medium text-brand-800 hover:underline">
                            {r.receipt_number}
                          </Link>
                          <p className="text-xs text-ink-muted">{r.invoice_numbers.join(", ")}</p>
                        </Td>
                        <Td className="whitespace-nowrap">{fmtDate(r.received_on, locale)}</Td>
                        <Td>
                          {r.learner_name}
                          <p className="text-xs text-ink-muted">{r.student_number}</p>
                        </Td>
                        <Td>
                          {t(`payments.method.${r.method}`)}
                          {r.reference && <p className="break-all text-xs text-ink-muted">{r.reference}</p>}
                        </Td>
                        <Td className="text-right">
                          <Money minor={r.amount_minor} currency={r.currency} />
                        </Td>
                        <Td>
                          <PaymentStateBadge reversed={!!r.reversal_number} t={t} />
                          {r.reconciled && <p className="mt-1 text-xs text-ink-muted">{t("payments.list.reconciled")}</p>}
                        </Td>
                      </tr>
                      {r.reversal_number && (
                        <tr className="text-danger">
                          <Td className="pl-8">{r.reversal_number}</Td>
                          <Td className="whitespace-nowrap">{fmtDate(r.reversed_on, locale)}</Td>
                          <Td>{t("payments.list.reversalOf", { number: r.receipt_number })}</Td>
                          <Td>{t(`payments.method.${r.method}`)}</Td>
                          <Td className="text-right">
                            <Money minor={-r.amount_minor} currency={r.currency} />
                          </Td>
                          <Td />
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </Table>
            </div>
            <Pager page={page} hasMore={page * PAYMENTS_PAGE < data.total} href={(p) => `${base}/payments?${query({ page: String(p) })}`} t={t} />
          </Card>
        </>
      )}
    </>
  );
}
