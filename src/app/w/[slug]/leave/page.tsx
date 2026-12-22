import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarOff, Inbox, UserRoundX } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { myLeave } from "@/server/services/leave";
import { firstParam } from "../classes/labels";
import { BalanceItem, LeaveModuleOff, LeaveStatusBadge, LeaveTabs, YearNav, dayCount, leaveDates } from "./parts";
import { LeaveRequestForm } from "./request-form";

export async function generateMetadata() {
  return { title: (await getT())("leave.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

/** The employee's own page: balances, a new request, and every request with its state. */
export default async function MyLeavePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}/leave`;
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.title")} t={t} />;
  if (!ctx.isEmployee) {
    if (can(ctx, "leave.manage")) redirect(`${base}/requests`);
    return (
      <>
        <PageHeader title={t("leave.title")} />
        <Card>
          <EmptyState icon={UserRoundX} title={t("leave.noAccess")} body={t("leave.noAccessBody")} />
        </Card>
      </>
    );
  }

  const yearParam = Number(firstParam(sp.year));
  const view = await myLeave(ctx, { year: Number.isInteger(yearParam) && yearParam > 0 ? yearParam : undefined });

  return (
    <>
      <PageHeader title={t("leave.title")} description={t("leave.intro")} />
      <LeaveTabs ctx={ctx} active="mine" t={t} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={t("leave.balance.title")} />
          {view.balances.length === 0 ? (
            <EmptyState icon={CalendarOff} title={t("leave.balance.empty")} body={t("leave.balance.emptyBody")} />
          ) : (
            <div className="p-4 sm:p-5">
              <YearNav year={view.year} hrefFor={(y) => `${base}?year=${y}`} locale={locale} t={t} />
              <ul className="divide-y divide-line">
                {view.balances.map((b) => (
                  <li key={b.type_id} className="py-3 first:pt-0 last:pb-0">
                    <BalanceItem b={b} t={t} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        {view.types.length > 0 && (
          <Card>
            <CardHeader title={t("leave.form.title")} />
            <div className="p-4 sm:p-5">
              <LeaveRequestForm slug={slug} today={ctx.today} types={view.types} />
            </div>
          </Card>
        )}
        <Card className="lg:col-span-2">
          <CardHeader title={t("leave.mine.requests")} />
          {view.requests.length === 0 ? (
            <EmptyState icon={Inbox} title={t("leave.mine.empty")} body={t("leave.mine.emptyBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {view.requests.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/requests/${r.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-surface sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <span className="min-w-0">
                      <span className="block font-medium break-words text-ink">{leaveDates(t, locale, r)}</span>
                      <span className="block text-sm break-words text-ink-muted">
                        {r.type_name} · {dayCount(t, r.days)}
                      </span>
                    </span>
                    <span className="shrink-0">
                      <LeaveStatusBadge status={r.status} t={t} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
