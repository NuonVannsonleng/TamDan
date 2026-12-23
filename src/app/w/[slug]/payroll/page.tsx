import Link from "next/link";
import { Banknote, ListPlus, Plus } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { listRuns } from "@/server/services/payroll";
import { formatMoney } from "@/lib/money";
import { intlLocale } from "@/lib/i18n";
import { fmtDate, fmtDateTime } from "../students/people-ui";
import { payrollGate, ReviewNotice, RunBadge } from "./parts";

export const metadata = { title: "Payroll export" };

export default async function PayrollPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const denied = payrollGate(ctx, t);
  if (denied) return denied;
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/payroll`;
  const runs = await listRuns(ctx);
  const add = (
    <LinkButton href={`${base}/new`}>
      <Plus aria-hidden className="h-4 w-4" />
      {t("workforce.payroll.new")}
    </LinkButton>
  );
  return (
    <>
      <PageHeader
        title={t("workforce.payroll.title")}
        description={t("workforce.payroll.intro")}
        actions={
          <>
            {add}
            <LinkButton href={`${base}/components`} variant="secondary">
              <ListPlus aria-hidden className="h-4 w-4" />
              {t("workforce.payroll.components")}
            </LinkButton>
          </>
        }
      />
      <ReviewNotice t={t} />
      <Card>
        {runs.length === 0 ? (
          <EmptyState icon={Banknote} title={t("workforce.payroll.empty")} body={t("workforce.payroll.emptyBody")} actions={add} />
        ) : (
          <ul className="divide-y divide-line">
            {runs.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/${r.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span className="min-w-0">
                    <span className="block break-words font-medium text-brand-800">{r.name}</span>
                    <span className="block text-sm">{t("workforce.contracts.range", { from: fmtDate(r.period_start, locale), to: fmtDate(r.period_end, locale) })}</span>
                    <span className="block text-xs text-ink-muted">
                      {t("workforce.payroll.people", { count: r.employees })}
                      {r.last_exported_at && ` · ${t("workforce.payroll.lastExported", { time: fmtDateTime(r.last_exported_at, locale, ctx.institution.timezone) })}`}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm tabular-nums">
                      {t("workforce.payroll.net")} <strong>{formatMoney(r.net_minor, r.currency)}</strong>
                    </span>
                    <RunBadge status={r.status} t={t} />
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
