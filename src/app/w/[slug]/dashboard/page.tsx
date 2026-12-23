import Link from "next/link";
import { CheckCircle2, ClipboardList, Lock } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, Stat, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { directorDashboard } from "@/server/services/dashboard";
import { listCampuses } from "@/server/services/campuses";
import { isIsoDate, nowTimeInTz, hhmm } from "@/lib/dates";
import { RateFigure, RegisterBadge, FormulaNote } from "../attendance/badges";
import { fmtDate } from "../attendance/format";
import { sessionTitle } from "../attendance/session-card";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("attendance.dashboard.title") };
}

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ date?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}`;

  if (!can(ctx, "dashboard.view"))
    return (
      <>
        <PageHeader title={t("attendance.dashboard.title")} />
        <Card>
          <EmptyState icon={Lock} title={t("attendance.dashboard.noAccess")} body={t("attendance.dashboard.noAccessBody")} actions={<LinkButton href={base}>{t("attendance.dashboard.goToday")}</LinkButton>} />
        </Card>
      </>
    );

  const date = isIsoDate(sp.date) ? sp.date : ctx.today;
  const d = await directorDashboard(ctx, date);
  const attendanceOn = moduleEnabled(ctx, "attendance") && can(ctx, "attendance.view");
  const reg = (state: "submitted" | "missing", campus?: string) => `${base}/attendance?date=${date}&state=${state}${campus ? `&campus=${campus}` : ""}`;
  const now = date === ctx.today ? nowTimeInTz(ctx.institution.timezone) : null;

  // Every campus in scope appears, even before any register is submitted there.
  const campuses = attendanceOn ? (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "attendance.view", c.id)) : [];
  const byCampus = new Map(d.attendance.campuses.map((c) => [c.id, c]));
  const empty = { attended: 0, eligible: 0, rate: null, submittedRegisters: 0 };
  // Scheduled sessions per campus and kind (from the missing list + submitted count).
  const missingBy = (campusId: string, daily: boolean) => d.today.missing.filter((m) => m.campus_id === campusId && (m.section_kind === "homeroom") === daily).length;

  return (
    <>
      <PageHeader
        title={t("attendance.dashboard.title")}
        description={t("attendance.dashboard.intro")}
        actions={
          <form method="get" action={`${base}/dashboard`} className="flex items-end gap-2">
            <div>
              <label htmlFor="dash-date" className="mb-1 block text-sm font-medium text-ink">
                {t("attendance.dashboard.date")}
              </label>
              <input id="dash-date" type="date" name="date" defaultValue={date} className={inputClass} />
            </div>
            <button type="submit" className={buttonClass("secondary", "md")}>
              {t("attendance.dashboard.show")}
            </button>
          </form>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("attendance.dashboard.activeStudents")} value={d.activeStudents} href={`${base}/students?status=active`} hint={t("attendance.dashboard.distinct")} />
        <Stat label={t("attendance.dashboard.activeEmployees")} value={d.activeEmployees} href={`${base}/employees?status=active`} hint={t("attendance.dashboard.distinct")} />
        {attendanceOn && (
          <>
            <Stat
              label={t("attendance.dashboard.submitted")}
              value={d.today.submitted}
              href={reg("submitted")}
              tone={d.today.total > 0 && d.today.submitted === d.today.total ? "ok" : undefined}
              hint={t("attendance.dashboard.ofScheduled", { count: d.today.submitted, total: d.today.total })}
            />
            <Stat
              label={t("attendance.dashboard.missing")}
              value={d.today.missing.length}
              href={reg("missing")}
              tone={d.today.missing.length ? "warn" : undefined}
              hint={[d.today.drafts ? t("attendance.dashboard.drafts", { count: d.today.drafts }) : null, d.today.cancelled ? t("attendance.dashboard.cancelled", { count: d.today.cancelled }) : null].filter(Boolean).join(" · ") || undefined}
            />
          </>
        )}
      </div>

      {!attendanceOn ? (
        <Alert tone="info" className="mt-4">
          {t("attendance.dashboard.attendanceOff")}
        </Alert>
      ) : (
        <>
          <Card className="mt-4">
            <CardHeader title={t("attendance.dashboard.attendanceTitle", { date: fmtDate(locale, date, "long") })} description={t("attendance.dashboard.separateNote")} />
            <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
              <div>
                <p className="mb-1 text-sm font-medium text-ink">{t("attendance.dashboard.daily")}</p>
                <RateFigure r={d.attendance.daily} />
                <p className="mt-1 text-xs text-ink-muted">{t("attendance.rate.registers", { count: d.attendance.daily.submittedRegisters })}</p>
              </div>
              <div>
                <p className="mb-1 text-sm font-medium text-ink">{t("attendance.dashboard.sessions")}</p>
                <RateFigure r={d.attendance.sessions} />
                <p className="mt-1 text-xs text-ink-muted">{t("attendance.rate.registers", { count: d.attendance.sessions.submittedRegisters })}</p>
              </div>
              <div className="sm:col-span-2">
                <FormulaNote />
              </div>
            </div>
          </Card>

          <Card className="mt-4">
            <CardHeader
              title={t("attendance.dashboard.missingTitle")}
              actions={
                d.today.missing.length > 0 ? (
                  <Link href={reg("missing")} className={buttonClass("secondary", "sm")}>
                    {t("attendance.dashboard.openRegisters")}
                  </Link>
                ) : undefined
              }
            />
            {d.today.total === 0 ? (
              <EmptyState icon={ClipboardList} title={t("attendance.dashboard.noSessions")} />
            ) : d.today.missing.length === 0 ? (
              <EmptyState icon={CheckCircle2} title={t("attendance.dashboard.missingNone")} />
            ) : (
              <ul className="divide-y divide-line">
                {d.today.missing.map((m) => {
                  const upcoming = now !== null && hhmm(m.start_time) > now;
                  return (
                    <li key={m.id}>
                      <Link href={`${base}/attendance/${m.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-surface sm:flex-row sm:items-center sm:justify-between sm:px-5">
                        <span className="min-w-0">
                          <span className="block font-medium break-words text-ink">{sessionTitle(m)}</span>
                          <span className="block text-sm text-ink-muted">
                            <span className="tabular-nums">
                              {hhmm(m.start_time)}–{hhmm(m.end_time)}
                            </span>
                            {" · "}
                            {m.teachers.length ? m.teachers.join(", ") : t("attendance.list.noTeacher")}
                            {campuses.length > 1 ? ` · ${m.campus_name}` : ""}
                          </span>
                        </span>
                        <span className="flex flex-wrap gap-1.5">
                          <RegisterBadge sessionStatus={m.status} registerStatus={m.register_status} />
                          {upcoming && <span className="text-xs text-ink-muted">{t("attendance.status.upcoming")}</span>}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card className="mt-4">
            <CardHeader title={t("attendance.dashboard.byCampus")} />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <caption className="sr-only">{t("attendance.dashboard.byCampus")}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="border-b border-line bg-surface px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      {t("attendance.dashboard.campus")}
                    </th>
                    <th scope="col" className="border-b border-line bg-surface px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      {t("attendance.dashboard.daily")}
                    </th>
                    <th scope="col" className="border-b border-line bg-surface px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      {t("attendance.dashboard.sessions")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {campuses.map((c) => {
                    const a = byCampus.get(c.id);
                    return (
                      <tr key={c.id} className="align-top">
                        <th scope="row" className="border-b border-line px-4 py-3 font-medium text-ink">
                          {c.name}
                        </th>
                        {([true, false] as const).map((daily) => {
                          const r = a ? (daily ? a.daily : a.sessions) : empty;
                          const missing = missingBy(c.id, daily);
                          return (
                            <td key={String(daily)} className="border-b border-line px-4 py-3">
                              <RateFigure r={r} compact showFormula={false} />
                              <p className="mt-1 text-xs text-ink-muted">
                                <Link href={reg("submitted", c.id)} className="inline-flex min-h-7 items-center text-brand-700 underline-offset-2 hover:underline">
                                  {t("attendance.dashboard.registersLine", { submitted: r.submittedRegisters, total: r.submittedRegisters + missing })}
                                </Link>
                                {missing > 0 && (
                                  <>
                                    {" · "}
                                    <Link href={reg("missing", c.id)} className="inline-flex min-h-7 items-center text-warn underline-offset-2 hover:underline">
                                      {t("attendance.dashboard.missingLine", { count: missing })}
                                    </Link>
                                  </>
                                )}
                              </p>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 sm:px-5">
              <FormulaNote />
            </div>
          </Card>
        </>
      )}
    </>
  );
}
