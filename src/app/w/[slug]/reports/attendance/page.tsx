import Link from "next/link";
import { ClipboardX, Info, ShieldOff, SlidersHorizontal } from "lucide-react";
import { Alert, Card, EmptyState, LinkButton, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { attendanceReport } from "@/server/services/reports";
import { formatRate, type RateSummary } from "@/server/services/attendance";
import { listCampuses } from "@/server/services/campuses";
import { listSections } from "@/server/services/academics";
import { isIsoDate } from "@/lib/dates";
import { ReportActions, ReportHeading, reportTd, reportTh } from "../report-parts";

export const metadata = { title: "Attendance summary" };

type SP = { from?: string; to?: string; campusId?: string; sectionId?: string };

export default async function AttendanceReportPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}/reports`;

  if (!moduleEnabled(ctx, "reports") || !can(ctx, "reports.view") || !can(ctx, "attendance.view")) {
    return (
      <Card>
        <EmptyState icon={ShieldOff} title={t("reports.attendance.noAccess")} body={t("reports.attendance.noAccessBody")} actions={<LinkButton href={base}>{t("reports.title")}</LinkButton>} />
      </Card>
    );
  }

  // Defaults: the current month up to today (institution time zone).
  const filters = {
    from: sp.from || `${ctx.today.slice(0, 8)}01`,
    to: sp.to || ctx.today,
    campusId: sp.campusId || undefined,
    sectionId: sp.sectionId || undefined,
  };
  const scope = ctx.scope.get("attendance.view") ?? null;
  const [allCampuses, sections] = await Promise.all([listCampuses(ctx), can(ctx, "academics.view") ? listSections(ctx, { includeArchived: true }) : Promise.resolve([])]);
  const campuses = scope === null ? allCampuses : allCampuses.filter((c) => scope.includes(c.id));
  const sectionOptions = sections.filter((s) => (scope === null || scope.includes(s.campus_id)) && (!filters.campusId || s.campus_id === filters.campusId));

  let report: Awaited<ReturnType<typeof attendanceReport>> | null = null;
  let badFilters = false;
  try {
    report = await attendanceReport(ctx, filters);
  } catch (e) {
    if (e instanceof AppError && e.code === "validation") badFilters = true;
    else throw e;
  }

  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => !!v) as [string, string][]).toString();
  const campusLabel = (v: string | undefined) => (!v || v === "all" ? t("reports.filters.allCampuses") : v);

  return (
    <>
      <Link href={base} className="mb-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline print:hidden">
        ← {t("reports.title")}
      </Link>

      {/* Filters (screen only) */}
      <Card className="mb-5 print:hidden">
        <form method="get" className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink sm:col-span-2 lg:col-span-5">
            <SlidersHorizontal aria-hidden className="h-4 w-4" />
            {t("reports.filters.title")}
          </h2>
          <Field id="f-from" label={t("reports.filters.from")}>
            <input id="f-from" name="from" type="date" required defaultValue={isIsoDate(filters.from) ? filters.from : ""} className={inputClass} />
          </Field>
          <Field id="f-to" label={t("reports.filters.to")}>
            <input id="f-to" name="to" type="date" required defaultValue={isIsoDate(filters.to) ? filters.to : ""} className={inputClass} />
          </Field>
          <Field id="f-campus" label={t("reports.filters.campus")}>
            <select id="f-campus" name="campusId" defaultValue={filters.campusId ?? ""} className={inputClass}>
              <option value="">{t("reports.filters.allCampuses")}</option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="f-section" label={t("reports.filters.section")}>
            <select id="f-section" name="sectionId" defaultValue={filters.sectionId ?? ""} className={inputClass}>
              <option value="">{t("reports.filters.allSections")}</option>
              {sectionOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={buttonClass("primary")}>
              {t("reports.filters.apply")}
            </button>
            <Link href={`${base}/attendance`} className={buttonClass("ghost")}>
              {t("reports.filters.reset")}
            </Link>
          </div>
        </form>
      </Card>

      {badFilters || !report ? (
        <Alert tone="error">{t("reports.error.badFilters")}</Alert>
      ) : (
        <article aria-labelledby="report-title">
          <ReportHeading
            institution={report.meta.institution}
            title={t("reports.attendance.title")}
            facts={[
              [t("reports.meta.dateRange"), t("reports.meta.range", { from: filters.from, to: filters.to })],
              [t("reports.meta.campus"), campusLabel(report.meta.filters.campus)],
              [t("reports.meta.section"), report.meta.filters.section ?? t("reports.filters.allSections")],
            ]}
            generated={t("reports.meta.generated", { time: report.meta.generatedAt })}
            timezone={t("reports.meta.timezone", { tz: report.meta.timezone })}
          />
          <ReportActions
            exportHref={`/api/w/${slug}/exports/attendance?${qs}`}
            exportLabel={t("reports.actions.exportCsv")}
            canExport={can(ctx, "reports.export")}
            exportHint={t("reports.actions.exportHint")}
            noExport={t("reports.actions.noExport")}
          />
          <p className="mb-3 flex items-start gap-2 text-sm text-ink-muted print:text-xs print:text-black">
            <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0 print:hidden" />
            <span>
              {t("reports.attendance.formula")} {t("reports.attendance.intro")}
            </span>
          </p>

          {report.rows.length === 0 ? (
            <Card>
              <EmptyState icon={ClipboardX} title={t("reports.attendance.noRecords")} body={t("reports.attendance.noRecordsBody")} />
            </Card>
          ) : (
            <>
              {report.total.eligible === 0 && (
                <Alert tone="info" className="mb-3" title={t("reports.attendance.noEligible")}>
                  {t("reports.attendance.noEligibleBody")}
                </Alert>
              )}
              <div className="overflow-x-auto rounded-2xl border border-line bg-card card-shadow print:overflow-visible print:rounded-none print:border-0">
                <table className="w-full min-w-[760px] border-collapse text-sm tabular-nums print:min-w-0">
                  <caption className="sr-only">{t("reports.attendance.tableCaption")}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={reportTh}>
                        {t("reports.attendance.campus")}
                      </th>
                      <th scope="col" className={reportTh}>
                        {t("reports.attendance.section")}
                      </th>
                      <th scope="col" className={reportTh}>
                        {t("reports.attendance.kind")}
                      </th>
                      {NUM_COLS.map((c) => (
                        <th key={c} scope="col" className={`${reportTh} text-right`}>
                          {t(`reports.attendance.${c}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((r) => (
                      <tr key={r.section_id}>
                        <td className={reportTd}>{r.campus_name}</td>
                        <th scope="row" className={`${reportTd} text-left font-medium`}>
                          {r.section_name}
                        </th>
                        <td className={reportTd}>{t(`reports.kind.${r.kind}`)}</td>
                        {NUM_COLS.map((c) => (
                          <td key={c} className={`${reportTd} text-right ${c === "rate" ? "font-semibold" : ""}`}>
                            {r[c]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow label={t("reports.attendance.totalAll")} s={report.total} strong />
                    {report.totals.daily.submittedRegisters > 0 && report.totals.sessions.submittedRegisters > 0 && (
                      <>
                        <TotalRow label={t("reports.attendance.totalDaily")} s={report.totals.daily} />
                        <TotalRow label={t("reports.attendance.totalSessions")} s={report.totals.sessions} />
                      </>
                    )}
                  </tfoot>
                </table>
              </div>
              <p className="mt-2 text-xs text-ink-muted print:text-black">{t("reports.attendance.separateNote")}</p>
            </>
          )}
        </article>
      )}
    </>
  );
}

const NUM_COLS = ["registers", "present", "late", "absent", "excused", "attended", "eligible", "rate"] as const;

function TotalRow({ label, s, strong }: { label: string; s: RateSummary; strong?: boolean }) {
  const vals: Record<(typeof NUM_COLS)[number], string | number> = {
    registers: s.submittedRegisters,
    present: s.present,
    late: s.late,
    absent: s.absent,
    excused: s.excused,
    attended: s.attended,
    eligible: s.eligible,
    rate: formatRate(s),
  };
  return (
    <tr className={strong ? "bg-surface font-semibold print:bg-white" : "text-ink-muted print:text-black"}>
      <th scope="row" colSpan={3} className={`${reportTd} text-left`}>
        {label}
      </th>
      {NUM_COLS.map((c) => (
        <td key={c} className={`${reportTd} text-right`}>
          {vals[c]}
        </td>
      ))}
    </tr>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
    </div>
  );
}
