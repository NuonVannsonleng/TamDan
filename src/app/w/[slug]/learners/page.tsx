// Guardian portal: a learner switcher and only the information each verified link allows.
// The workspace context is rebuilt on every request, so a revoked link disappears immediately.
import Link from "next/link";
import { CalendarDays, EyeOff, HeartHandshake } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listEnrollments, myLearners } from "@/server/services/students";
import { listSessions } from "@/server/services/academics";
import { personAttendance } from "@/server/services/attendance";
import { addDays, nowTimeInTz } from "@/lib/dates";
import { intlLocale } from "@/lib/i18n";
import { StudentStatusBadge, fmtDate } from "../students/people-ui";
import { learnerOverviews } from "@/server/services/portal";
import { LearnerOverview } from "../learner-overview";
import { LearnerSwitch } from "../learner-switch";
import { AttendanceHistory } from "../students/attendance-card";

export const metadata = { title: "My learners" };

type SP = Record<string, string | string[] | undefined>;

export default async function LearnersPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const learners = await myLearners(ctx);
  const base = `/w/${slug}/learners`;

  if (!learners.length) {
    return (
      <>
        <PageHeader title={t("people.learners.title")} />
        <Card>
          <EmptyState icon={HeartHandshake} title={t("people.learners.empty")} body={t("people.learners.emptyBody")} />
        </Card>
      </>
    );
  }

  const requested = Array.isArray(sp.learner) ? sp.learner[0] : sp.learner;
  const selected = learners.find((l) => l.person_id === requested) ?? learners[0];
  const scope = ctx.guardianOf.find((g) => g.studentPersonId === selected.person_id)!;
  const from = ctx.today;
  const to = addDays(ctx.today, 6);

  const [overview] = await learnerOverviews(ctx, selected.person_id);
  const [schedule, attendance] = await Promise.all([
    scope.canViewSchedule && moduleEnabled(ctx, "academics")
      ? listEnrollments(ctx, selected.person_id)
          .then((en) => {
            const ids = [...new Set(en.filter((e) => e.end_date === null || e.end_date >= from).map((e) => e.section_id))];
            return ids.length ? listSessions(ctx, { from, to, sectionIds: ids }) : [];
          })
          .catch((e) => {
            if (e instanceof AppError) return null;
            throw e;
          })
      : Promise.resolve(null),
    scope.canViewAttendance && moduleEnabled(ctx, "attendance")
      ? personAttendance(ctx, selected.person_id).catch((e) => {
          if (e instanceof AppError) return null;
          throw e;
        })
      : Promise.resolve(null),
  ]);

  const byDay = new Map<string, NonNullable<typeof schedule>>();
  for (const s of schedule ?? []) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);

  return (
    <>
      <PageHeader title={t("people.learners.title")} description={t("people.learners.intro")} />
      <LearnerSwitch label={t("people.learners.switcher")} learners={learners} selected={selected.person_id} href={(id) => `${base}?learner=${id}`} />
      <Card className="mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold">{selected.display_name}</h2>
            <p className="font-mono text-xs text-ink-muted">{selected.student_number}</p>
          </div>
          <StudentStatusBadge status={selected.status} t={t} />
        </div>
        {scope.canViewResults && moduleEnabled(ctx, "progression") && (
          <div className="border-t border-line px-4 sm:px-5">
            <Link href={`${base}/${selected.person_id}/transcript`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
              {t("progression.myLink")}
            </Link>
          </div>
        )}
      </Card>

      {overview && (overview.scores !== "off" || overview.fees !== "off") && (
        <div className="mb-5">
          <LearnerOverview base={`/w/${slug}`} today={ctx.today} now={nowTimeInTz(ctx.institution.timezone)} o={overview} t={t} locale={await getLocale()} parts={["scores", "fees"]} />
        </div>
      )}

      {!scope.canViewSchedule && !scope.canViewAttendance && (
        <Card>
          <EmptyState icon={EyeOff} title={t("people.learners.nothingShared")} body={t("people.learners.nothingSharedBody")} />
        </Card>
      )}

      {scope.canViewSchedule && (
        <Card id="schedule" className="mb-5 scroll-mt-20">
          <CardHeader title={t("people.learners.schedule")} description={t("people.learners.scheduleIntro", { from: fmtDate(from, locale), to: fmtDate(to, locale) })} />
          {!schedule || schedule.length === 0 ? (
            <EmptyState icon={CalendarDays} title={t("people.learners.noSessions")} />
          ) : (
            <ol className="divide-y divide-line">
              {[...byDay.entries()].map(([day, sessions]) => (
                <li key={day} className="px-4 py-3 sm:px-5">
                  <h3 className="text-sm font-semibold">{fmtDate(day, locale)}</h3>
                  <ul className="mt-1 space-y-1">
                    {sessions.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="tabular-nums text-ink-muted">
                          {String(s.start_time).slice(0, 5)}–{String(s.end_time).slice(0, 5)}
                        </span>
                        <span>{s.course_name ? `${s.course_name} · ${s.section_name}` : s.section_name}</span>
                        {s.room_name && <span className="text-ink-muted">· {s.room_name}</span>}
                        {s.status === "cancelled" && <Badge tone="warn">{t("people.learners.cancelled")}</Badge>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}

      {scope.canViewAttendance && (
        <section id="attendance" aria-labelledby="att-h" className="scroll-mt-20">
          <h2 id="att-h" className="mb-3 text-base font-semibold">
            {t("people.learners.attendance")}
          </h2>
          {attendance ? (
            <AttendanceHistory rows={attendance.rows} summary={attendance.summary} t={t} locale={locale} />
          ) : (
            <Card>
              <EmptyState icon={EyeOff} title={t("people.learners.attendanceUnavailable")} />
            </Card>
          )}
        </section>
      )}
    </>
  );
}
