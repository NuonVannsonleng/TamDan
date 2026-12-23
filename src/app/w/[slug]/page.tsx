// Today: the role-aware home page. Each role gets its clear next action (spec 5F, section 6).
import Link from "next/link";
import { CalendarDays, CheckCircle2, CircleSlash, ClipboardCheck, Inbox, UserRound, UserRoundCheck, UsersRound, UserRoundX, XCircle } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Stat, buttonClass } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { setupChecklist } from "@/server/services/institutions";
import { classAssigners, myPendingRegisters, personAttendance, sessionsOn } from "@/server/services/attendance";
import { directorDashboard } from "@/server/services/dashboard";
import { listSessions } from "@/server/services/academics";
import { listInbox } from "@/server/services/announcements";
import { myLearners } from "@/server/services/students";
import { getEmployee } from "@/server/services/employees";
import { COVER_GRACE_DAYS, myCoverSessions } from "@/server/services/cover";
import { leaveNotices } from "@/server/services/leave";
import { addDays, hhmm, startOfWeek } from "@/lib/dates";
import { MarkBadge, RateFigure, RegisterBadge } from "./attendance/badges";
import { fmtDate, fmtDateTime, fmtWeekdayDate } from "./attendance/format";
import { CoverMark, SessionCard, sessionTitle } from "./attendance/session-card";
import { leaveDates } from "./leave/parts";

export default async function TodayPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}`;
  const today = ctx.today;
  const attendanceOn = moduleEnabled(ctx, "attendance");

  // ── Owner during setup ──
  const setup =
    can(ctx, "institution.manage") && !ctx.institution.setup_completed_at
      ? await setupChecklist(ctx).then((c) => {
          const v = Object.values(c);
          return Math.round((v.filter(Boolean).length / v.length) * 100);
        })
      : null;

  // ── Educator ──
  const isTeacherRole = ctx.roles.has("teacher");
  const canTake = attendanceOn && can(ctx, "attendance.take");
  const mySessions = canTake ? await sessionsOn(ctx, today, { mine: true }) : [];
  const pending = canTake ? await myPendingRegisters(ctx, startOfWeek(today), addDays(today, -1)) : [];
  const showTeacher = canTake && (isTeacherRole || mySessions.length > 0 || pending.length > 0);
  const noAssignments = showTeacher && isTeacherRole && ctx.teachingSectionIds.length === 0 && mySessions.length === 0 && pending.length === 0;
  const assigners = noAssignments ? await classAssigners(ctx) : [];

  // ── Employees: decisions on their own leave, and classes they cover (a week ahead, and the last
  // few days while a register is still open) ──
  const notices = await leaveNotices(ctx);
  const covers = (await myCoverSessions(ctx, addDays(today, -COVER_GRACE_DAYS), addDays(today, 7))).filter((c) => c.status === "scheduled" && (c.date >= today || (c.can_open_register && c.register_status !== "submitted")));

  // ── Director / registrar ──
  const dash = can(ctx, "dashboard.view") ? await directorDashboard(ctx) : null;
  const dashAttendance = !!dash && attendanceOn && can(ctx, "attendance.view");

  // ── Student ──
  const studentSessions = ctx.isStudent && moduleEnabled(ctx, "academics") ? await listSessions(ctx, { from: today, to: today, mine: true }) : null;
  const studentAttendance = ctx.isStudent && attendanceOn ? await personAttendance(ctx, ctx.personId) : null;

  // ── Guardian: approved information only ──
  const learners = ctx.guardianOf.length ? await myLearners(ctx) : [];
  const learnerRates = new Map(
    await Promise.all(
      learners.map(async (l) => {
        const g = ctx.guardianOf.find((x) => x.studentPersonId === l.person_id);
        if (!g?.canViewAttendance || !attendanceOn) return [l.person_id, null] as const;
        try {
          return [l.person_id, (await personAttendance(ctx, l.person_id)).summary] as const;
        } catch {
          return [l.person_id, null] as const;
        }
      }),
    ),
  );

  // ── Everyone: inbox; non-teaching staff: own profile ──
  const inbox = (await listInbox(ctx, locale)).slice(0, 3);
  const onlySelfService = !showTeacher && !dash && !ctx.isStudent && learners.length === 0 && setup === null;
  const showProfile = ctx.roles.has("staff") || onlySelfService;
  const employee = showProfile ? await getEmployee(ctx, ctx.personId).catch(() => null) : null;
  const tz = ctx.institution.timezone;

  return (
    <>
      <PageHeader title={t("nav.today")} description={`${fmtDate(locale, today, "full")} · ${ctx.institution.name}`} />

      <div className="space-y-4">
        {setup !== null && (
          <div className="flex flex-col gap-3 rounded-xl border border-brand-100 bg-brand-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-ink">{t("setup.banner", { percent: setup })}</p>
              <div
                className="mt-2 h-2 w-full max-w-md overflow-hidden rounded-full bg-white"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={setup}
                aria-label={t("nav.setup")}
              >
                <div className="bar-fill h-full rounded-full bg-brand-700" style={{ width: `${setup}%` }} />
              </div>
            </div>
            <LinkButton href={`${base}/setup`}>{t("setup.bannerAction")}</LinkButton>
          </div>
        )}

        {(notices.length > 0 || covers.length > 0) && (
          <Card>
            <CardHeader title={t("leave.today.title")} />
            <ul className="divide-y divide-line">
              {notices.map((n) => {
                const Icon = n.status === "approved" ? CheckCircle2 : n.status === "declined" ? XCircle : CircleSlash;
                return (
                  <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                      <p className="flex items-start gap-2 font-medium text-ink">
                        <Icon aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 ${n.status === "approved" ? "text-ok" : "text-danger"}`} />
                        {t(`leave.today.${n.status}`)}
                      </p>
                      <p className="text-sm text-ink-muted">{leaveDates(t, locale, n)}</p>
                    </div>
                    <LinkButton href={`${base}/leave/requests/${n.id}`} variant="secondary" size="sm" className="min-h-10">
                      {t("leave.today.openLeave")}
                    </LinkButton>
                  </li>
                );
              })}
              {covers.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                  <div className="min-w-0">
                    <p className="flex items-start gap-2 font-medium break-words text-ink">
                      <UserRoundCheck aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" />
                      {t("leave.today.cover", { section: c.section_name, time: hhmm(c.start_time) })}
                    </p>
                    <p className="text-sm break-words text-ink-muted">
                      {[fmtWeekdayDate(locale, c.date), t("leave.today.coverFor", { name: c.absent_name }), c.room_name].filter(Boolean).join(" · ")}
                    </p>
                    {c.note && (
                      <p className="text-sm break-words text-ink">
                        {t("leave.cover.noteLabel")}: {c.note}
                      </p>
                    )}
                    {attendanceOn && !can(ctx, "attendance.take") && <p className="text-sm text-warn">{t("leave.today.noRegister")}</p>}
                  </div>
                  {attendanceOn && c.can_open_register && c.register_status !== "submitted" && (
                    <LinkButton href={`${base}/attendance/${c.id}`} variant="secondary" size="sm" className="min-h-10">
                      <ClipboardCheck aria-hidden className="h-4 w-4" />
                      {t("leave.today.openRegister")}
                    </LinkButton>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}

        {showTeacher &&
          (noAssignments ? (
            <Card>
              <EmptyState
                icon={UserRoundX}
                title={t("attendance.today.noAssignments")}
                body={
                  <>
                    {t("attendance.today.noAssignmentsBody")}
                    <span className="mt-3 block font-medium text-ink">{t("attendance.today.whoCanAssign")}</span>
                    {assigners.length ? (
                      <span className="mt-1 block">
                        {assigners.map((a, i) => (
                          <span key={i} className="block">
                            {a.name} · {a.roles.map((r) => t(`role.${r}`)).join(", ")}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="mt-1 block">{t("attendance.today.noAssigners")}</span>
                    )}
                  </>
                }
              />
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader
                  title={t("attendance.today.myClasses")}
                  description={
                    mySessions.length
                      ? t("attendance.today.registersProgress", {
                          submitted: mySessions.filter((s) => s.register_status === "submitted").length,
                          total: mySessions.filter((s) => s.status === "scheduled").length,
                        })
                      : undefined
                  }
                  actions={
                    <Link href={`${base}/attendance`} className={buttonClass("ghost", "sm")}>
                      {t("attendance.today.allRegisters")}
                    </Link>
                  }
                />
                {mySessions.length === 0 ? (
                  <EmptyState
                    icon={CalendarDays}
                    title={t("attendance.today.noClassesToday")}
                    body={t("attendance.today.noClassesTodayBody")}
                    actions={
                      moduleEnabled(ctx, "academics") ? (
                        <LinkButton href={`${base}/timetable`} variant="secondary">
                          {t("attendance.today.openTimetable")}
                        </LinkButton>
                      ) : undefined
                    }
                  />
                ) : (
                  <ul className="divide-y divide-line">
                    {mySessions.map((s) => (
                      <SessionCard key={s.id} s={s} base={base} t={t} prominent />
                    ))}
                  </ul>
                )}
              </Card>
              <Card>
                <CardHeader title={t("attendance.today.missing")} />
                {pending.length === 0 ? (
                  <p className="flex items-center gap-2 px-4 py-3 text-sm text-ink-muted sm:px-5">
                    <CheckCircle2 aria-hidden className="h-4 w-4 text-ok" />
                    {t("attendance.today.missingNone")}
                  </p>
                ) : (
                  <ul className="divide-y divide-line">
                    {pending.map((p) => (
                      <li key={p.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-semibold text-ink">{fmtWeekdayDate(locale, p.date)}</span>
                            <span className="tabular-nums text-ink-muted">
                              {hhmm(p.start_time)}–{hhmm(p.end_time)}
                            </span>
                            <RegisterBadge sessionStatus="scheduled" registerStatus={p.register_status} />
                          </p>
                          <p className="font-medium break-words text-ink">{sessionTitle(p)}</p>
                          <CoverMark coverFor={p.cover_for} t={t} />
                        </div>
                        <LinkButton href={`${base}/attendance/${p.id}`} className="w-full sm:w-auto">
                          <ClipboardCheck aria-hidden className="h-5 w-5" />
                          {p.register_status === "draft" ? t("attendance.list.continue") : t("attendance.list.take")}
                        </LinkButton>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          ))}

        {dash && (
          <Card>
            <CardHeader
              title={t("attendance.today.overview")}
              actions={
                <LinkButton href={`${base}/dashboard`} variant="secondary" size="sm">
                  {t("attendance.today.openDashboard")}
                </LinkButton>
              }
            />
            <div className="grid grid-cols-2 gap-3 p-4 sm:p-5 lg:grid-cols-4">
              <Stat label={t("attendance.dashboard.activeStudents")} value={dash.activeStudents} href={`${base}/students?status=active`} />
              <Stat label={t("attendance.dashboard.activeEmployees")} value={dash.activeEmployees} href={`${base}/employees?status=active`} />
              {dashAttendance && (
                <>
                  <Stat
                    label={t("attendance.dashboard.submitted")}
                    value={dash.today.submitted}
                    href={`${base}/attendance?date=${today}&state=submitted`}
                    hint={t("attendance.dashboard.ofScheduled", { count: dash.today.submitted, total: dash.today.total })}
                  />
                  <Stat
                    label={t("attendance.dashboard.missing")}
                    value={dash.today.missing.length}
                    href={`${base}/attendance?date=${today}&state=missing`}
                    tone={dash.today.missing.length ? "warn" : undefined}
                  />
                </>
              )}
            </div>
          </Card>
        )}

        {studentSessions && (
          <Card>
            <CardHeader
              title={t("attendance.today.timetable")}
              actions={
                <Link href={`${base}/timetable`} className={buttonClass("ghost", "sm")}>
                  {t("attendance.today.openTimetable")}
                </Link>
              }
            />
            {studentSessions.length === 0 ? (
              <EmptyState icon={CalendarDays} title={t("attendance.today.noSessions")} />
            ) : (
              <ul className="divide-y divide-line">
                {studentSessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                      <p className="font-semibold tabular-nums text-ink">
                        {hhmm(s.start_time)}–{hhmm(s.end_time)}
                      </p>
                      <p className="font-medium break-words text-ink">{sessionTitle(s)}</p>
                      <p className="text-sm text-ink-muted">{[s.teachers.join(", "), s.room_name].filter(Boolean).join(" · ")}</p>
                    </div>
                    {s.status === "cancelled" && <RegisterBadge sessionStatus="cancelled" registerStatus={null} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {studentAttendance && (
          <Card>
            <CardHeader
              title={t("attendance.today.recentAttendance")}
              actions={
                <Link href={`${base}/my-attendance`} className={buttonClass("ghost", "sm")}>
                  {t("attendance.today.seeAll")}
                </Link>
              }
            />
            <div className="p-4 sm:p-5">
              <RateFigure r={studentAttendance.summary} compact />
            </div>
            {studentAttendance.rows.length > 0 && (
              <ul className="divide-y divide-line border-t border-line">
                {studentAttendance.rows.slice(0, 5).map((r, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm sm:px-5">
                    <span className="min-w-0">
                      <span className="font-medium text-ink">{fmtWeekdayDate(locale, r.date)}</span> <span className="text-ink-muted">{sessionTitle(r)}</span>
                    </span>
                    <MarkBadge mark={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {learners.length > 0 && (
          <Card>
            <CardHeader
              title={t("attendance.today.learners")}
              description={t("attendance.today.learnersBody")}
              actions={
                <LinkButton href={`${base}/learners`} variant="secondary" size="sm">
                  {t("attendance.today.openLearners")}
                </LinkButton>
              }
            />
            <ul className="divide-y divide-line">
              {learners.map((l) => {
                const r = learnerRates.get(l.person_id) ?? null;
                return (
                  <li key={l.person_id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-medium break-words text-ink">
                        <UsersRound aria-hidden className="h-4 w-4 text-ink-muted" />
                        {l.display_name}
                      </p>
                      <div className="mt-1 text-sm">
                        {r ? <RateFigure r={r} compact showFormula={false} /> : <span className="text-ink-muted">{t("attendance.today.attendanceHidden")}</span>}
                      </div>
                    </div>
                    <LinkButton href={`${base}/learners?learner=${l.person_id}`} variant="secondary" className="w-full sm:w-auto">
                      {t("attendance.today.openLearner")}
                    </LinkButton>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        <Card>
          <CardHeader
            title={t("attendance.today.inbox")}
            actions={
              <LinkButton href={`${base}/inbox`} variant="secondary" size="sm">
                <Inbox aria-hidden className="h-4 w-4" />
                {t("attendance.today.openInbox")}
              </LinkButton>
            }
          />
          {inbox.length === 0 ? (
            <p className="px-4 py-3 text-sm text-ink-muted sm:px-5">{t("attendance.today.inboxEmpty")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {inbox.map((m) => (
                <li key={m.id}>
                  <Link href={`${base}/inbox`} className="block px-4 py-3 hover:bg-surface sm:px-5">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium break-words text-ink">{m.title}</span>
                      {!m.read_at && <Badge tone="brand">{t("attendance.today.unread")}</Badge>}
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-muted">
                      <time dateTime={new Date(m.published_at).toISOString()}>{fmtDateTime(locale, m.published_at, tz)}</time>
                      {m.author ? ` · ${m.author}` : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {showProfile && (
          <Card>
            <CardHeader title={t("attendance.today.yourSpace")} />
            <div className="flex flex-wrap gap-2 p-4 sm:p-5">
              {employee && (
                <LinkButton href={`${base}/employees/${ctx.personId}`} variant="secondary">
                  <UserRound aria-hidden className="h-4 w-4" />
                  {t("attendance.today.profile")}
                </LinkButton>
              )}
              <LinkButton href="/account" variant="secondary">
                {t("attendance.today.account")}
              </LinkButton>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
