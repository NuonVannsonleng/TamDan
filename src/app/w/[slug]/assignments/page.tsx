// Assignments: a learner's own list (status per assignment), and for teachers/staff the
// assignments in their sections with submission counts.
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { myAssignments, teacherAssignments, type MyAssignmentRow, type TeacherAssignmentRow } from "@/server/services/submissions";
import { fmtDateTime } from "../attendance/format";
import { StatusBadge, fmtNum, sectionTitle, type Status } from "../gradebook/ui";
import { SubmissionBadge } from "./ui";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("assignments.title") };
}

export default async function AssignmentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "assignments")) notFound();
  const t = await getT();
  const locale = await getLocale();
  const tz = ctx.institution.timezone;
  const isStaff = can(ctx, "grades.enter") || can(ctx, "grades.view") || can(ctx, "grades.review") || can(ctx, "academics.manage");
  if (!ctx.isStudent && !isStaff) notFound();
  const swallow = (e: unknown) => {
    if (e instanceof AppError) return null;
    throw e;
  };
  const [mine, teaching] = await Promise.all([
    ctx.isStudent ? myAssignments(ctx).catch(swallow) : Promise.resolve(null),
    isStaff ? teacherAssignments(ctx).catch(swallow) : Promise.resolve(null),
  ]);
  const base = `/w/${slug}/assignments`;
  const due = (d: Date | null) => (d ? t("assignments.due", { time: fmtDateTime(locale, d, tz) }) : t("assignments.noDue"));

  return (
    <>
      <PageHeader title={t("assignments.title")} description={ctx.isStudent ? t("assignments.introStudent") : t("assignments.introStaff")} />
      <div className="space-y-5">
        {mine && (
          <Card>
            <CardHeader title={t("assignments.mine")} />
            {mine.length === 0 ? (
              <EmptyState icon={FileText} title={t("assignments.emptyStudent")} />
            ) : (
              <ul className="divide-y divide-line">
                {mine.map((a: MyAssignmentRow) => (
                  <li key={a.id}>
                    <Link href={`${base}/${a.id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                      <span className="min-w-0">
                        <span className="block font-medium break-words text-ink">{a.title}</span>
                        <span className="block text-xs text-ink-muted">
                          {sectionTitle({ name: a.section_name, course_name: a.course_name })} · {due(a.due_at)}
                        </span>
                        {a.result && (
                          <span className="block text-xs text-ink">
                            {t("assignments.result", { score: a.result.mark === "graded" ? `${fmtNum(a.result.score)} / ${fmtNum(a.result.max_score)}` : t(`gradebook.mark.${a.result.mark}`) })}
                          </span>
                        )}
                      </span>
                      <SubmissionBadge status={a.status} t={t} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {teaching && (
          <Card>
            <CardHeader title={t("assignments.teaching")} description={t("assignments.teachingHint")} />
            {teaching.length === 0 ? (
              <EmptyState icon={FileText} title={t("assignments.emptyStaff")} body={t("assignments.emptyStaffBody")} />
            ) : (
              <ul className="divide-y divide-line">
                {teaching.map((a: TeacherAssignmentRow) => (
                  <li key={a.id}>
                    <Link href={`${base}/${a.id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                      <span className="min-w-0">
                        <span className="block font-medium break-words text-ink">{a.title}</span>
                        <span className="block text-xs text-ink-muted">
                          {sectionTitle({ name: a.section_name, course_name: a.course_name })} · {due(a.due_at)}
                        </span>
                        <span className="block text-xs text-ink-muted">{t("assignments.counts", { submitted: a.submitted, enrolled: a.enrolled, late: a.late })}</span>
                      </span>
                      <StatusBadge status={a.results_status as Status} t={t} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
