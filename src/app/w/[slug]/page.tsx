// Home: one screen for every role. First what waits for this person (spec 5F, section 6), then the news.
import Link from "next/link";
import { BookOpenText, CalendarDays, CheckCircle2, CircleSlash, ClipboardCheck, Newspaper, UserRound, UserRoundCheck, UserRoundX, XCircle } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, buttonClass, cx } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { setupChecklist } from "@/server/services/institutions";
import { classAssigners, myPendingRegisters, sessionsOn } from "@/server/services/attendance";
import { directorDashboard } from "@/server/services/dashboard";
import { listInbox } from "@/server/services/announcements";
import { learnerOverviews } from "@/server/services/portal";
import { getEmployee } from "@/server/services/employees";
import { listEvents } from "@/server/services/events";
import { attendanceTrend, todos } from "@/server/services/home";
import { COVER_GRACE_DAYS, myCoverSessions } from "@/server/services/cover";
import { leaveNotices } from "@/server/services/leave";
import { addDays, hhmm, nowTimeInTz, startOfWeek, todayInTz } from "@/lib/dates";
import { timeAgo } from "@/lib/ago";
import { RegisterBadge } from "./attendance/badges";
import { fmtWeekdayDate } from "./attendance/format";
import { CoverMark, SessionCard, sessionTitle } from "./attendance/session-card";
import { Feed } from "./feed/feed";
import { feedPage } from "./feed/posts";
import { schoolView } from "@/components/institution";
import { ComingUp, HomeHeader, NextClass, SchoolToday, ShareNews, TodoCard } from "./home-parts";
import { leaveDates } from "./leave/parts";
import { LearnerOverview } from "./learner-overview";

const NOTICES = 3;
const EVENTS = 3;
/** How long the home screen points new people to their guide. */
const NEW_DAYS = 14;

export async function generateMetadata() {
  return { title: (await getT())("nav.home") };
}

export default async function TodayPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}`;
  const today = ctx.today;
  const tz = ctx.institution.timezone;
  const now = nowTimeInTz(tz);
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

  // ── Learner, and guardian for each linked learner: approved information only ──
  const learners = await learnerOverviews(ctx);

  // The class that needs the teacher now or next; every other class of the day is in the list below it.
  const open = mySessions.filter((s) => s.can_take && s.register_status !== "submitted");
  const next = open.find((s) => hhmm(s.end_time) > now) ?? open[0];
  const others = mySessions.filter((s) => s !== next);

  // ── Everyone: work that waits, news, events, notices ──
  const canPublish = moduleEnabled(ctx, "announcements") && can(ctx, "announcements.publish");
  const [todo, trend, news, events, inbox] = await Promise.all([
    todos(ctx, dashAttendance ? dash.today.missing : []),
    dashAttendance ? attendanceTrend(ctx) : [],
    feedPage(ctx, t, locale),
    moduleEnabled(ctx, "events") ? listEvents(ctx).then((e) => e.rows.slice(0, EVENTS)) : [],
    listInbox(ctx, locale),
  ]);
  const notices3 = inbox.filter((m) => m.kind === "notice").slice(0, NOTICES);
  const onlySelfService = !showTeacher && !dash && learners.length === 0 && setup === null;
  const showProfile = ctx.roles.has("staff") || onlySelfService;
  const employee = showProfile ? await getEmployee(ctx, ctx.personId).catch(() => null) : null;

  return (
    <>
      <HomeHeader name={ctx.user.displayName} today={today} now={now} t={t} locale={locale} />

      {/* Phones: work, then what's coming, then the news. Wide screens: the middle part moves to the side. */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:grid-rows-[auto_1fr] xl:gap-x-6">
        <div className="space-y-4 empty:hidden">
          {setup !== null && (
            <div className="flex flex-col gap-3 rounded-2xl border border-brand-100 bg-brand-50 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">{t("setup.banner", { percent: setup })}</p>
                <div
                  className="mt-2 h-2 w-full max-w-md overflow-hidden rounded-full bg-card"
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

          {setup === null && ctx.joinedAt && addDays(todayInTz(tz, ctx.joinedAt), NEW_DAYS) >= today && (
            <Link href={`${base}/guide`} className="flex items-center gap-3 rounded-2xl border border-brand-100 bg-brand-50 p-4 active:scale-[0.99]">
              <BookOpenText aria-hidden className="h-6 w-6 shrink-0 text-brand-800" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink">{t("guide.new")}</span>
                <span className="block text-sm text-ink-muted">{t("guide.newBody")}</span>
                <span className="mt-1 block font-medium text-brand-800 underline">{t("guide.newOpen")}</span>
              </span>
            </Link>
          )}

          {next && <NextClass s={next} now={now} base={base} t={t} />}
          {(todo.length > 0 || dash) && <TodoCard todos={todo} base={base} t={t} />}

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
                {(others.length > 0 || !next) && (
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
                        {others.map((s) => (
                          <SessionCard key={s.id} s={s} base={base} t={t} />
                        ))}
                      </ul>
                    )}
                  </Card>
                )}
                {pending.length > 0 && (
                  <Card>
                    <CardHeader title={t("attendance.today.missing")} />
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
                  </Card>
                )}
              </>
            ))}

          {dash && <SchoolToday d={dash} trend={trend} attendance={dashAttendance} base={base} today={today} t={t} locale={locale} />}

          {learners.map((o) => (
            <LearnerOverview key={o.person_id} base={base} today={today} now={now} o={o} t={t} locale={locale} />
          ))}
        </div>

        <aside aria-label={t("home.aside")} className="space-y-4 empty:hidden xl:col-start-2 xl:row-span-2 xl:row-start-1">
          {events.length > 0 && <ComingUp events={events} base={base} t={t} locale={locale} />}
          {/* On phones the bell already leads there, and the news comes sooner without it. */}
          {notices3.length > 0 && (
            <Card className="max-xl:hidden">
              <CardHeader
                title={t("home.notices")}
                actions={
                  <LinkButton href={`${base}/inbox`} variant="ghost" size="sm">
                    {t("home.seeAll")}
                  </LinkButton>
                }
              />
              <ul className="p-2">
                {notices3.map((m) => (
                  <li key={m.id}>
                    <Link href={m.link_path ? `${base}${m.link_path}` : `${base}/inbox`} className="flex gap-3 rounded-xl p-2 hover:bg-surface-2">
                      <span aria-hidden className={cx("mt-2 h-2.5 w-2.5 shrink-0 rounded-full", m.read_at ? "bg-transparent" : "bg-action")} />
                      <span className="min-w-0">
                        <span className={cx("block break-words leading-snug text-ink", !m.read_at && "font-semibold")}>
                          {m.title}
                          {!m.read_at && <span className="sr-only"> ({t("comms.inbox.unread")})</span>}
                        </span>
                        <time dateTime={new Date(m.published_at).toISOString()} className="text-sm text-ink-muted">
                          {timeAgo(locale, m.published_at, tz, t("feed.now"))}
                        </time>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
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
        </aside>

        <section aria-labelledby="news-title" className="min-w-0 space-y-4">
          <h2 id="news-title" className="pt-2 text-xl font-bold tracking-tight text-heading">
            {t("feed.title")}
          </h2>
          {canPublish && <ShareNews name={ctx.user.displayName} href={`${base}/announcements`} t={t} />}
          {news.posts.length ? (
            <Feed slug={slug} school={schoolView(ctx.institution, locale)} first={news.posts} more={news.more} />
          ) : (
            <Card>
              <EmptyState icon={Newspaper} title={t("feed.empty")} body={t(canPublish ? "feed.emptyPublisher" : "feed.emptyBody")} />
            </Card>
          )}
        </section>
      </div>
    </>
  );
}
