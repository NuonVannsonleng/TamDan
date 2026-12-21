import Link from "next/link";
import { BarChart3, ChevronRight, ClipboardList, Search, ShieldOff } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listSections } from "@/server/services/academics";

export const metadata = { title: "Reports" };

export default async function ReportsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string }> }) {
  const { slug } = await params;
  const { q: rawQ } = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const q = (rawQ ?? "").trim().slice(0, 80);
  const reportsAccess = moduleEnabled(ctx, "reports") && can(ctx, "reports.view");
  const isTeacher = ctx.teachingSectionIds.length > 0;
  // Teachers may print their own class lists even without the reports permission.
  if (!reportsAccess && !isTeacher) {
    return (
      <>
        <PageHeader title={t("reports.title")} />
        <Card>
          <EmptyState icon={ShieldOff} title={t("reports.error.noReports")} body={t("reports.error.noReportsBody")} actions={<LinkButton href={`/w/${slug}`}>{t("nav.today")}</LinkButton>} />
        </Card>
      </>
    );
  }
  const canAttendance = reportsAccess && can(ctx, "attendance.view");
  // Class rosters: staff who can see students, or teachers for their own sections.
  const canRosters = can(ctx, "academics.view") && (can(ctx, "students.view") || isTeacher);
  const sections = canRosters ? await listSections(ctx, { q: q || undefined }) : [];
  const visible = can(ctx, "students.view") ? sections : sections.filter((s) => ctx.teachingSectionIds.includes(s.id));
  const multiCampus = new Set(visible.map((s) => s.campus_id)).size > 1;
  return (
    <>
      <PageHeader title={t("reports.title")} description={reportsAccess ? t("reports.intro") : t("reports.hub.teacherIntro")} />
      <div className="grid gap-5 lg:grid-cols-2">
        {reportsAccess && (
          <Card>
            <CardHeader title={t("reports.hub.attendanceTitle")} description={t("reports.hub.attendanceDesc")} />
            <div className="p-4 sm:p-5">
              {canAttendance ? (
                <LinkButton href={`/w/${slug}/reports/attendance`}>
                  <BarChart3 aria-hidden className="h-4 w-4" />
                  {t("reports.hub.attendanceOpen")}
                </LinkButton>
              ) : (
                <p className="flex items-start gap-2 text-sm text-ink-muted">
                  <ShieldOff aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                  {t("reports.hub.attendanceUnavailable")}
                </p>
              )}
            </div>
          </Card>
        )}
        <Card className={reportsAccess ? "" : "lg:col-span-2"}>
          <CardHeader title={t("reports.hub.classListsTitle")} description={t("reports.hub.classListsDesc")} />
          {!canRosters ? (
            <p className="flex items-start gap-2 p-4 text-sm text-ink-muted sm:p-5">
              <ShieldOff aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
              {t("reports.hub.classListsUnavailable")}
            </p>
          ) : (
            <>
              <form method="get" role="search" className="flex flex-wrap items-end gap-2 border-b border-line p-4 sm:px-5">
                <div className="min-w-0 flex-1">
                  <label htmlFor="report-q" className="mb-1 block text-sm font-medium text-ink">
                    {t("reports.hub.searchLabel")}
                  </label>
                  <input id="report-q" name="q" type="search" defaultValue={q} placeholder={t("reports.hub.searchPlaceholder")} className={inputClass} />
                </div>
                <button type="submit" className={buttonClass("secondary")}>
                  <Search aria-hidden className="h-4 w-4" />
                  {t("reports.hub.search")}
                </button>
              </form>
              {visible.length === 0 ? (
                <EmptyState icon={ClipboardList} title={t("reports.hub.noSections")} body={isTeacher || can(ctx, "students.view") ? t("reports.hub.noSectionsBody") : t("reports.hub.noSectionsTeacher")} />
              ) : (
                <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto">
                  {visible.map((s) => (
                    <li key={s.id}>
                      <Link
                        href={`/w/${slug}/reports/class-list/${s.id}`}
                        aria-label={t("reports.hub.openClassList", { name: s.name })}
                        className="flex min-h-11 items-center gap-3 px-4 py-2.5 hover:bg-surface-2 sm:px-5"
                      >
                        <ClipboardList aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-sm font-medium text-ink">{s.name}</span>
                          <span className="block text-xs text-ink-muted">
                            {[s.course_name, multiCampus ? s.campus_name : null, t("reports.hub.learners", { count: s.enrolled })].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
