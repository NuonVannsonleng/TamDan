// Guardian portal: a learner switcher and only the information each verified link allows.
// The workspace context is rebuilt on every request, so a revoked link disappears immediately.
import Link from "next/link";
import { CalendarDays, EyeOff, HeartHandshake } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader, cx } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listEnrollments, myLearners } from "@/server/services/students";
import { listSessions } from "@/server/services/academics";
import { personAttendance } from "@/server/services/attendance";
import { addDays } from "@/lib/dates";
import { intlLocale } from "@/lib/i18n";
import { StudentStatusBadge, fmtDate } from "../students/people-ui";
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
      {learners.length > 1 && (
        <nav aria-label={t("people.learners.switcher")} className="-mx-1 mb-5 overflow-x-auto">
          <ul className="flex min-w-max gap-2 px-1">
            {learners.map((l) => {
              const active = l.person_id === selected.person_id;
              return (
                <li key={l.person_id}>
                  <Link
                    href={`${base}?learner=${l.person_id}`}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium",
                      active ? "border-brand-700 bg-brand-700 text-white" : "border-line bg-white text-ink hover:bg-surface-2",
                    )}
                  >
                    {l.display_name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      <Card className="mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold">{selected.display_name}</h2>
            <p className="font-mono text-xs text-ink-muted">{selected.student_number}</p>
          </div>
          <StudentStatusBadge status={selected.status} t={t} />
        </div>
        {/* Phase 2: published results (gradebook module, link must allow results). */}
        {scope.canViewResults && moduleEnabled(ctx, "gradebook") && (
          <div className="flex flex-wrap gap-x-6 border-t border-line px-4 py-3 sm:px-5">
            <Link href={`${base}/${selected.person_id}/results`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
              {t("gradebook.guardian.open")} →
            </Link>
            {moduleEnabled(ctx, "progression") && (
              <Link href={`${base}/${selected.person_id}/transcript`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
                {t("progression.myLink")} →
              </Link>
            )}
          </div>
        )}
      </Card>

      {!scope.canViewSchedule && !scope.canViewAttendance && (
        <Card>
          <EmptyState icon={EyeOff} title={t("people.learners.nothingShared")} body={t("people.learners.nothingSharedBody")} />
        </Card>
      )}

      {scope.canViewSchedule && (
        <Card className="mb-5">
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
        <section aria-labelledby="att-h">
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
