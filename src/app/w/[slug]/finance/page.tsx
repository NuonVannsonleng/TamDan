// Finance overview: what is owed, per currency, and a search for a learner's account.
import Link from "next/link";
import { Download, FilePlus2, Receipt, Search, Settings } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AGE_BUCKETS, canManageDefinitions, financeOverview, getFinanceSettings, searchLearners } from "@/server/services/fees";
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
  const [currencies, learners, settings] = await Promise.all([financeOverview(ctx), searchLearners(ctx, q), getFinanceSettings(ctx)]);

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
              <dl className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-4">
                {(
                  [
                    [t("fees.overview.invoiced"), c.invoicedMinor, false],
                    [t("fees.overview.received"), c.receivedMinor, false],
                    [t("fees.overview.outstanding"), c.outstandingMinor, false],
                    [t("fees.overview.overdue"), c.overdueMinor, c.overdueMinor > 0],
                  ] as const
                ).map(([k, v, late]) => (
                  <div key={k} className="rounded-lg border border-line p-3">
                    <dt className="text-sm text-ink-muted">{k}</dt>
                    <dd className={late ? "mt-1 text-xl font-semibold text-danger" : "mt-1 text-xl font-semibold text-ink"}>
                      <Money minor={v} currency={c.currency} />
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="grid gap-5 border-t border-line p-4 sm:p-5 lg:grid-cols-2">
                <section aria-labelledby={`age-${c.currency}`}>
                  <h3 id={`age-${c.currency}`} className="text-sm font-semibold text-ink">
                    {t("fees.overview.ageing")}
                  </h3>
                  <p className="text-xs text-ink-muted">{t("fees.overview.ageingHint")}</p>
                  <dl className="mt-2 divide-y divide-line text-sm">
                    {AGE_BUCKETS.map((b) => (
                      <div key={b} className="flex justify-between gap-3 py-2">
                        <dt>{t(`fees.age.${b}`)}</dt>
                        <dd>
                          <Money minor={c.ageing[b]} currency={c.currency} className="font-medium" />
                        </dd>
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
                          <Link href={`${base}/students/${l.personId}`} className="flex min-h-11 items-start justify-between gap-3 py-2 text-sm hover:bg-surface-2">
                            <span className="min-w-0">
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
