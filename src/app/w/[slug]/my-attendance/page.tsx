import { CalendarCheck, Lock } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { personAttendance } from "@/server/services/attendance";
import { hhmm, isIsoDate } from "@/lib/dates";
import { MarkBadge, RateFigure, FormulaNote } from "../attendance/badges";
import { fmtDate } from "../attendance/format";
import { sessionTitle } from "../attendance/session-card";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("attendance.my.title") };
}

export default async function MyAttendancePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}`;

  if (!moduleEnabled(ctx, "attendance"))
    return (
      <>
        <PageHeader title={t("attendance.my.title")} />
        <Alert tone="info">{t("attendance.list.moduleOff")}</Alert>
      </>
    );
  if (!ctx.isStudent)
    return (
      <>
        <PageHeader title={t("attendance.my.title")} />
        <Card>
          <EmptyState icon={Lock} title={t("attendance.my.notStudent")} body={t("attendance.my.notStudentBody")} actions={<LinkButton href={base}>{t("nav.today")}</LinkButton>} />
        </Card>
      </>
    );

  const from = isIsoDate(sp.from) ? sp.from : undefined;
  const to = isIsoDate(sp.to) ? sp.to : undefined;
  const { rows, summary } = await personAttendance(ctx, ctx.personId, { from, to });

  return (
    <>
      <PageHeader title={t("attendance.my.title")} description={t("attendance.my.intro")} />

      <form method="get" action={`${base}/my-attendance`} className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-card card-shadow p-3">
        <div>
          <label htmlFor="my-from" className="mb-1 block text-sm font-medium text-ink">
            {t("attendance.my.from")}
          </label>
          <input id="my-from" type="date" name="from" defaultValue={from} className={inputClass} />
        </div>
        <div>
          <label htmlFor="my-to" className="mb-1 block text-sm font-medium text-ink">
            {t("attendance.my.to")}
          </label>
          <input id="my-to" type="date" name="to" defaultValue={to} className={inputClass} />
        </div>
        <button type="submit" className={buttonClass("secondary", "md")}>
          {t("attendance.my.show")}
        </button>
      </form>

      <Card className="mb-4">
        <CardHeader title={t("attendance.rate.label")} />
        <div className="grid gap-4 p-4 sm:grid-cols-[auto_1fr] sm:p-5">
          <RateFigure r={summary} />
          <ul className="flex flex-wrap content-start gap-2 text-sm">
            {(["present", "late", "absent", "excused"] as const).map((k) => (
              <li key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 tabular-nums">
                <MarkBadge mark={k} />
                <strong>{summary[k]}</strong>
              </li>
            ))}
          </ul>
          <div className="sm:col-span-2">
            <FormulaNote />
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title={t("attendance.my.records")} />
        {rows.length === 0 ? (
          <EmptyState icon={CalendarCheck} title={t("attendance.my.empty")} body={t("attendance.my.emptyBody")} />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {rows.map((r, i) => (
                <li key={`${r.date}-${r.start_time}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">
                      <time dateTime={r.date}>{fmtDate(locale, r.date)}</time> <span className="tabular-nums text-ink-muted">{hhmm(r.start_time)}</span>
                    </p>
                    <p className="text-sm break-words text-ink-muted">{sessionTitle(r)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <MarkBadge mark={r.status} />
                    {r.corrected && <span className="text-xs text-ink-muted">{t("attendance.submitted.corrected")}</span>}
                  </div>
                </li>
              ))}
            </ul>
            {rows.length >= 500 && <p className="px-4 py-3 text-xs text-ink-muted sm:px-5">{t("attendance.my.truncated")}</p>}
          </>
        )}
      </Card>
    </>
  );
}
