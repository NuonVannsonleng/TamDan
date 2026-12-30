// The institution's own TamDan plan. Nothing here touches student fees.
import Link from "next/link";
import { ReceiptText } from "lucide-react";
import { Alert, Badge, Card, CardHeader, cx, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { CustomPlanCard, EventList, fmtDay, InvoiceBadge, invoicePlanName, planName, PlanLimits, PlanPrice, PlanStateBadge, rowName } from "@/components/subscription";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { plansFor, subscriptionOverview } from "@/server/services/subscriptions";
import { intlLocale, type TFn } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { SettingsNoAccess } from "../settings/no-access";
import { setRenewalAction, withdrawCustomRequestAction } from "./actions";

export async function generateMetadata() {
  return { title: (await getT())("nav.subscription") };
}

function UsageRow({ label, used, limit, t }: { label: string; used: number; limit: number | null; t: TFn }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const full = limit !== null && used >= limit;
  return (
    <div>
      <div className="flex justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="tabular-nums">{limit === null ? t("subscription.usedNoLimit", { used }) : t("subscription.usedOf", { used, limit })}</span>
      </div>
      {limit !== null && (
        <div aria-hidden className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
          <div className={cx("bar-fill h-full rounded-full", pct >= 90 ? "bg-warn" : "bg-brand-700")} style={{ width: `${pct}%` }} />
        </div>
      )}
      {full && <p className="mt-1 text-xs text-ink-muted">{t("subscription.limitReached")}</p>}
    </div>
  );
}

export default async function SubscriptionPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ interval?: string }> }) {
  const { slug } = await params;
  const q = await searchParams;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "subscription.manage")) return <SettingsNoAccess titleKey="nav.subscription" />;
  const t = await getT();
  const lang = await getLocale();
  const locale = intlLocale(lang);
  const [o, plans] = await Promise.all([subscriptionOverview(ctx), plansFor(ctx)]);
  const base = `/w/${slug}/subscription`;
  const p = o.plan;
  const cur = o.currentPeriod;
  const active = p.state === "active";
  const paying = active && p.kind === "paid";
  const interval = (q.interval ?? cur?.billing_interval) === "year" ? "year" : "month";
  const day = (iso: string) => fmtDay(iso, locale);
  const upcoming = o.upcoming[0];
  const request = o.customRequest;
  const offered = request?.status === "offered" ? plans.find((x) => x.id === request.plan_id) : undefined;

  const title =
    p.kind === "trial" ? t("subscription.trialTitle") : p.kind === "complimentary" ? t("subscription.complimentaryTitle") : planName(p, lang) || t("subscription.none");
  let status: string;
  if (p.state === "read_only") status = t("subscription.status.read_only");
  else if (p.state === "grace") status = t("subscription.status.grace", { end: day(p.endsOn!), date: day(p.readOnlyFrom!) });
  else if (p.endsOn === null) status = t("subscription.status.open");
  else if (p.kind === "paid") status = t(o.renews ? "subscription.status.paid" : "subscription.status.paidEnding", { date: day(p.endsOn) });
  else status = t("subscription.status.until", { date: day(p.endsOn) });

  let next: string;
  if (upcoming) next = t("subscription.upcoming", { plan: invoicePlanName(upcoming, lang), date: day(upcoming.starts_on) });
  else if (o.next && p.endsOn) next = t("subscription.scheduled", { plan: planName(o.next, lang), interval: t(`subscription.interval.${o.next.interval}`), date: day(p.endsOn) });
  else if (paying) next = t(o.renews ? "subscription.nextRenew" : "subscription.nextEnds");
  else next = t(active && p.endsOn === null ? "subscription.nextNothing" : "subscription.nextChoose");

  return (
    <>
      <PageHeader title={t("nav.subscription")} description={t("subscription.intro")} />
      <div className="space-y-5">
        {o.openInvoice && (
          <Alert tone="warning" title={t("subscription.openInvoiceTitle", { number: o.openInvoice.number })}>
            <p>{t("subscription.openInvoiceBody", { amount: formatMoney(o.openInvoice.amount_minor - o.openInvoice.settled_minor, o.openInvoice.currency), date: day(o.openInvoice.due_on) })}</p>
            <Link href={`${base}/invoices/${o.openInvoice.id}`} className="inline-flex min-h-11 items-center font-semibold underline">
              {t("subscription.openInvoiceLink")}
            </Link>
          </Alert>
        )}

        <Card>
          <CardHeader title={title} description={status} actions={<PlanStateBadge plan={p} t={t} />} />
          <div className="grid gap-6 p-4 sm:grid-cols-2 sm:p-5">
            <div className="space-y-4">
              <h3 className="text-sm font-semibold">{t("subscription.usage")}</h3>
              <UsageRow label={t("subscription.activeStudents")} used={o.usage.students} limit={p.studentLimit} t={t} />
              <UsageRow label={t("subscription.campuses")} used={o.usage.campuses} limit={p.campusLimit} t={t} />
            </div>
            <div className="space-y-3 text-sm">
              <h3 className="font-semibold">{t("subscription.next")}</h3>
              {paying && cur && <p>{t("subscription.price", { price: formatMoney(cur.price_minor, cur.currency), per: t(`subscription.per.${cur.billing_interval}`) })}</p>}
              <p>{next}</p>
              <p className="text-ink-muted">{t("subscription.keepData")}</p>
              {paying && !upcoming && (
                <ActionButton
                  key={String(o.renews)}
                  action={setRenewalAction}
                  hidden={{ slug, renews: String(!o.renews) }}
                  confirm={o.renews ? t("subscription.stopRenewalConfirm", { date: day(p.endsOn!) }) : undefined}
                >
                  {t(o.renews ? "subscription.stopRenewal" : "subscription.resumeRenewal")}
                </ActionButton>
              )}
            </div>
          </div>
        </Card>

        <section aria-labelledby="plans">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="plans" className="text-lg font-semibold">
              {t("subscription.plans")}
            </h2>
            <nav aria-label={t("subscription.billedEvery")} className="flex rounded-lg border border-line bg-card p-1 text-sm">
              {(["month", "year"] as const).map((i) => (
                <Link
                  key={i}
                  href={`${base}?interval=${i}`}
                  scroll={false}
                  aria-current={i === interval ? "true" : undefined}
                  className={cx("inline-flex min-h-10 items-center rounded-md px-3", i === interval && "bg-action font-medium text-white")}
                >
                  {t(`subscription.interval.${i}`)}
                </Link>
              ))}
            </nav>
          </div>
          <div className={cx("grid gap-4 sm:grid-cols-2", plans.length > 4 ? "xl:grid-cols-3" : "xl:grid-cols-4")}>
            {plans.map((pl) => {
              const free = pl.price_month_minor === 0;
              const mine = active && p.kind !== "complimentary" && p.planId === pl.id && (free || cur?.billing_interval === interval);
              const settled = mine && o.renews && !o.next && !upcoming;
              return (
                <Card key={pl.id} className={cx("flex flex-col p-5", mine && "border-brand-700")}>
                  <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                    {rowName(pl, lang)} {mine && <Badge tone="brand">{t("subscription.current")}</Badge>}
                    {pl.institution_id && <Badge tone="navy">{t("subscription.custom.madeForYou")}</Badge>}
                  </h3>
                  <PlanPrice plan={pl} interval={interval} t={t} />
                  <div className="mb-5 mt-4 flex-1">
                    <PlanLimits plan={pl} t={t} />
                  </div>
                  {!settled && (
                    <LinkButton href={`${base}/change?plan=${pl.id}&interval=${interval}`} variant="secondary" aria-label={t(mine ? "subscription.keepNamed" : "subscription.chooseNamed", { plan: rowName(pl, lang) })}>
                      {t(mine ? "subscription.keep" : "subscription.choose")}
                    </LinkButton>
                  )}
                </Card>
              );
            })}
          </div>
          <div className="mt-4">
            <CustomPlanCard t={t} headingLevel="h3">
              {request?.status === "open" ? (
                <div className="space-y-3 text-sm">
                  <p>
                    {t("subscription.custom.open", {
                      date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: ctx.institution.timezone }).format(new Date(request.created_at)),
                      students: request.students,
                      campuses: request.campuses,
                    })}
                  </p>
                  <ActionButton action={withdrawCustomRequestAction} hidden={{ slug, id: request.id }} confirm={t("subscription.custom.withdrawConfirm")} successMessage={t("subscription.custom.withdrawn")}>
                    {t("subscription.custom.withdraw")}
                  </ActionButton>
                </div>
              ) : (
                <div className="space-y-3 text-sm">
                  {offered && <p>{t("subscription.custom.offered", { plan: rowName(offered, lang) })}</p>}
                  {request?.status === "declined" && <p className="break-words">{t("subscription.custom.declined", { reason: request.reply })}</p>}
                  <LinkButton href={`${base}/custom`} variant="secondary">
                    {t(request ? "subscription.custom.askAgain" : "subscription.custom.ask")}
                  </LinkButton>
                </div>
              )}
            </CustomPlanCard>
          </div>
        </section>

        <Card>
          <CardHeader title={t("subscription.invoices")} description={t("subscription.invoicesHint")} />
          {o.invoices.length === 0 ? (
            <EmptyState icon={ReceiptText} title={t("subscription.noInvoices")} />
          ) : (
            <Table caption={t("subscription.invoices")}>
              <thead>
                <tr>
                  <Th>{t("subscription.invoice.number")}</Th>
                  <Th>{t("subscription.invoice.plan")}</Th>
                  <Th>{t("subscription.invoice.issuedOn")}</Th>
                  <Th className="text-right">{t("subscription.invoice.amount")}</Th>
                  <Th>{t("common.status")}</Th>
                </tr>
              </thead>
              <tbody>
                {o.invoices.map((v) => (
                  <tr key={v.id}>
                    <Td>
                      <Link href={`${base}/invoices/${v.id}`} className="inline-flex min-h-8 items-center text-brand-700 underline">
                        {v.number}
                      </Link>
                    </Td>
                    <Td>{invoicePlanName(v, lang)}</Td>
                    <Td className="whitespace-nowrap">{day(v.issued_on)}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{formatMoney(v.amount_minor, v.currency)}</Td>
                    <Td>
                      <InvoiceBadge invoice={v} today={p.today} t={t} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        {o.events.length > 0 && (
          <Card>
            <CardHeader title={t("subscription.history")} />
            <EventList events={o.events} locale={locale} t={t} timeZone={ctx.institution.timezone} />
          </Card>
        )}
      </div>
    </>
  );
}
