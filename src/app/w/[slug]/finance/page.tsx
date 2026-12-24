// Finance overview: what is owed, per currency, and a search for a learner's account.
import Link from "next/link";
import { Download, FilePlus2, Receipt, Search, Settings } from "lucide-react";
import { Alert, Avatar, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AGE_BUCKETS, canManageDefinitions, financeOverview, getFinanceSettings, searchLearners } from "@/server/services/fees";
import { receivedByWeek } from "@/server/services/payments";
import { DayBars, Ring } from "@/components/figures";
import { formatMoney, minorToDecimal } from "@/lib/money";
import { intlLocale } from "@/lib/i18n";
import { Denied, LearnerLine, Money, firstParam, fmtDate } from "./invoices/ui";

export async function generateMetadata() {
  return { title: (await getT())("fees.overview.title") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function FinanceOverviewPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return <Denied title={t("fees.overview.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  const base = `/w/${slug}/finance`;
  const q = firstParam(sp.q).slice(0, 100);
  const [currencies, learners, settings, weekly] = await Promise.all([financeOverview(ctx), searchLearners(ctx, q), getFinanceSettings(ctx), receivedByWeek(ctx)]);
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const weekDay = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));
  /** Never 100% while something is missing, and never 0% when something came in. */
  const share = (part: number, whole: number) => `${part >= whole ? 100 : Math.min(99, Math.max(part > 0 ? 1 : 0, Math.round((part / whole) * 100)))}%`;
  const compact = (minor: number, currency: string) => (minor ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(Number(minorToDecimal(minor, currency))) : "");

  return (
    <>
      <PageHeader
        title={t("fees.overview.title")}
        description={t("fees.overview.intro")}
        actions={
          <>
            <LinkButton href={`${base}/settings`} variant="secondary">
              <Settings aria-hidden className="h-4 w-4" />
              {t("fees.settings.title")}
            </LinkButton>
            {can(ctx, "fees.manage") && (
              <LinkButton href={`${base}/invoices/new`}>
                <FilePlus2 aria-hidden className="h-4 w-4" />
                {t("fees.invoices.new")}
              </LinkButton>
            )}
          </>
        }
      />

      {!settings.paymentInstructions && canManageDefinitions(ctx) && (
        <Alert tone="info" className="mb-4">
          {t("fees.overview.noInstructions")}{" "}
          <Link href={`${base}/settings`} className="font-medium underline">
            {t("fees.settings.title")}
          </Link>
        </Alert>
      )}

      <Card className="mb-4">
        <form method="get" role="search" className="flex flex-wrap items-end gap-2 p-4 sm:px-5">
          <div className="min-w-0 flex-1 basis-56">
            <label htmlFor="fin-q" className="mb-1 block text-sm font-medium text-ink">
              {t("fees.searchLearner")}
            </label>
            <input id="fin-q" name="q" type="search" defaultValue={q} maxLength={100} className={inputClass} />
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            <Search aria-hidden className="h-4 w-4" />
            {t("common.search")}
          </button>
        </form>
        {q !== "" &&
          (learners.length === 0 ? (
            <div className="border-t border-line">
              <EmptyState icon={Search} title={t("fees.noLearnerFound")} body={t("fees.noLearnerFoundBody")} />
            </div>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {learners.map((s) => (
                <li key={s.person_id}>
                  <Link href={`${base}/students/${s.person_id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2 sm:px-5">
                    <LearnerLine student={s} extra={s.status === "active" ? undefined : t(`fees.studentStatus.${s.status}`)} />
                  </Link>
                </li>
              ))}
            </ul>
          ))}
      </Card>

      {currencies.length === 0 ? (
        <Card>
          <EmptyState
            icon={Receipt}
            title={t("fees.overview.empty")}
            body={t("fees.overview.emptyBody")}
            actions={
              <LinkButton href={`${base}/plans`} variant="secondary">
                {t("fees.plan.title")}
              </LinkButton>
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-muted">{currencies.length > 1 ? t("fees.perCurrency") : t("fees.overview.asOf", { date: fmtDate(ctx.today, locale) })}</p>
            <a href={`/api/w/${slug}/finance/outstanding`} className={buttonClass("secondary")} download>
              <Download aria-hidden className="h-4 w-4" />
              {t("fees.overview.export")}
            </a>
          </div>
          {currencies.map((c) => (
            <Card key={c.currency} className="mb-4">
              <CardHeader title={c.currency} description={t("fees.overview.openCount", { count: c.openInvoices })} />
              <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-2">
                <div className="flex min-w-0 flex-wrap items-center gap-x-7 gap-y-4">
                  {c.invoicedMinor > 0 && (
                    <Ring size={132} stroke={13} value={c.receivedMinor / c.invoicedMinor} label={t("fees.overview.receivedShare", { percent: share(c.receivedMinor, c.invoicedMinor) })}>
                      <span className="block text-2xl font-bold tabular-nums text-heading">{share(c.receivedMinor, c.invoicedMinor)}</span>
                      <span className="block text-xs text-ink-muted">{t("fees.overview.received")}</span>
                    </Ring>
                  )}
                  <dl className="min-w-0 flex-1 basis-52 space-y-2">
                    {(
                      [
                        [t("fees.overview.invoiced"), c.invoicedMinor, ""],
                        [t("fees.overview.received"), c.receivedMinor, ""],
                        [t("fees.overview.outstanding"), c.outstandingMinor, "text-lg font-bold"],
                        [t("fees.overview.overdue"), c.overdueMinor, c.overdueMinor > 0 ? "text-lg font-bold text-danger" : ""],
                      ] as const
                    ).map(([k, v, cls]) => (
                      <div key={k} className="flex items-baseline justify-between gap-3">
                        <dt className="text-sm text-ink-muted">{k}</dt>
                        <dd>
                          <Money minor={v} currency={c.currency} className={cls || "font-medium"} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
                {(() => {
                  const w = weekly.find((x) => x.currency === c.currency)?.weeks;
                  return (
                    w && (
                      <section aria-labelledby={`week-${c.currency}`} className="min-w-0">
                        <h3 id={`week-${c.currency}`} className="text-sm font-semibold text-ink">
                          {t("fees.overview.byWeek")}
                        </h3>
                        <DayBars
                          sparse
                          label={t("fees.overview.byWeek")}
                          days={w.map((x) => ({
                            key: x.from,
                            value: x.minor,
                            text: compact(x.minor, c.currency),
                            short: weekDay(x.from),
                            detail: t(x.payments === 1 ? "fees.overview.weekOne" : "fees.overview.week", { from: weekDay(x.from), to: weekDay(x.to), amount: formatMoney(x.minor, c.currency), count: x.payments }),
                            href: `${base}/payments?from=${x.from}&to=${x.to < ctx.today ? x.to : ctx.today}`,
                            current: x.to >= ctx.today,
                          }))}
                        />
                      </section>
                    )
                  );
                })()}
              </div>
              <div className="grid gap-5 border-t border-line p-4 sm:p-5 lg:grid-cols-2">
                <section aria-labelledby={`age-${c.currency}`}>
                  <h3 id={`age-${c.currency}`} className="text-sm font-semibold text-ink">
                    {t("fees.overview.ageing")}
                  </h3>
                  <p className="text-xs text-ink-muted">{t("fees.overview.ageingHint")}</p>
                  <dl className="mt-2 divide-y divide-line text-sm">
                    {AGE_BUCKETS.map((b) => (
                      <div key={b} className="py-2">
                        <div className="flex justify-between gap-3">
                          <dt>{t(`fees.age.${b}`)}</dt>
                          <dd>
                            <Money minor={c.ageing[b]} currency={c.currency} className="font-medium" />
                          </dd>
                        </div>
                        <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                          <div className="bar-fill h-full rounded-full bg-brand-600" style={{ width: `${c.outstandingMinor > 0 ? (c.ageing[b] / c.outstandingMinor) * 100 : 0}%` }} />
                        </div>
                      </div>
                    ))}
                  </dl>
                </section>
                <section aria-labelledby={`top-${c.currency}`}>
                  <h3 id={`top-${c.currency}`} className="text-sm font-semibold text-ink">
                    {t("fees.overview.largest")}
                  </h3>
                  {c.largest.length === 0 ? (
                    <p className="mt-2 text-sm text-ink-muted">{t("fees.overview.noOverdue")}</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-line">
                      {c.largest.map((l) => (
                        <li key={l.personId}>
                          <Link href={`${base}/students/${l.personId}`} className="-mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-2 text-sm hover:bg-surface-2">
                            <Avatar name={l.name} />
                            <span className="min-w-0 flex-1">
                              <span className="block break-words font-medium text-ink">{l.name}</span>
                              <span className="block text-xs text-ink-muted">{t("fees.overview.since", { number: l.studentNumber, date: fmtDate(l.oldestDue, locale) })}</span>
                            </span>
                            <Money minor={l.overdueMinor} currency={c.currency} className="font-semibold text-danger" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {c.overdueMinor > 0 && (
                    <Link href={`${base}/invoices?filter=overdue`} className="mt-1 inline-flex min-h-10 items-center text-sm text-brand-800 hover:underline">
                      {t("fees.overview.allOverdue")}
                    </Link>
                  )}
                </section>
              </div>
            </Card>
          ))}
        </>
      )}
    </>
  );
}
