import Link from "next/link";
import { Ban, BookOpen, CalendarOff, CalendarPlus, CalendarX2, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, FileText, MapPin, UserRound, UserRoundCheck } from "lucide-react";
import { Badge, Card, ClassTile, EmptyState, PageHeader, buttonClass, cx } from "@/components/ui";
import { classMark, hueOf } from "@/lib/hues";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, campusScope, moduleEnabled, type WorkspaceCtx } from "@/server/access/context";
import { listHolidays, listScheduleManagers, listSessions, onlyTeacherAcademics, type SessionRow } from "@/server/services/academics";
import { hasOwnTimetable } from "@/server/services/calendar-feed";
import { listCampuses } from "@/server/services/campuses";
import { myCoverSessions, visibleCovers } from "@/server/services/cover";
import { addDays, isIsoDate, isoWeekday, nowTimeInTz, startOfWeek } from "@/lib/dates";
import { intlLocale, type TFn } from "@/lib/i18n";
import { fmtDate, firstParam, hm, labeler, listName } from "../classes/labels";
import { CoverMark, sessionTitle } from "../attendance/session-card";
import { DayPager } from "./day-pager";
import { Peek } from "./peek";

export const metadata = { title: "Timetable" };

type SP = Promise<Record<string, string | string[] | undefined>>;

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/** How a session is covered, seen by this person. */
interface Mark {
  /** The caller is the substitute: name of the absent teacher. */
  forName?: string;
  by: string[];
  /** The caller may open this register as the substitute today. */
  open: boolean;
  /** Not one of the caller's own classes: only the register can be opened, never the class page. */
  coverOnly: boolean;
}

/** Assign overlapping sessions in a day to side-by-side lanes. */
function lanes(list: SessionRow[]) {
  const out: { s: SessionRow; lane: number; lanes: number }[] = [];
  let group: { s: SessionRow; lane: number }[] = [];
  let groupEnd = -1;
  const flush = () => {
    const n = Math.max(1, ...group.map((g) => g.lane + 1));
    for (const g of group) out.push({ ...g, lanes: n });
    group = [];
  };
  for (const s of [...list].sort((a, b) => minutes(a.start_time) - minutes(b.start_time))) {
    const st = minutes(s.start_time);
    if (st >= groupEnd && group.length) flush();
    const used = new Set(group.filter((g) => minutes(g.s.end_time) > st).map((g) => g.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    group.push({ s, lane });
    groupEnd = Math.max(groupEnd, minutes(s.end_time));
  }
  if (group.length) flush();
  return out;
}

export default async function TimetablePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}`;
  if (!moduleEnabled(ctx, "academics")) {
    return (
      <>
        <PageHeader title={t("nav.timetable")} />
        <Card>
          <EmptyState icon={CalendarX2} title={t("error.moduleDisabled")} />
        </Card>
      </>
    );
  }
  const dParam = firstParam(sp.date);
  const date = dParam && isIsoDate(dParam) ? dParam : ctx.today;
  const staffView = can(ctx, "academics.view") && !onlyTeacherAcademics(ctx);
  const scope = staffView ? campusScope(ctx, "academics.view") : [];
  const allCampuses = staffView ? await listCampuses(ctx) : [];
  const campuses = allCampuses.filter((c) => scope === null || scope.includes(c.id));
  const cParam = firstParam(sp.campus);
  const campusId = staffView && cParam && campuses.some((c) => c.id === cParam) ? cParam : undefined;
  const weekStart = startOfWeek(date);
  const weekEnd = addDays(weekStart, 6);
  const [listed, holidays, myCovers, covers] = await Promise.all([
    listSessions(ctx, { from: weekStart, to: weekEnd, mine: !staffView, campusId }),
    listHolidays(ctx),
    myCoverSessions(ctx, weekStart, weekEnd),
    visibleCovers(ctx, weekStart, weekEnd),
  ]);
  // Sessions this person covers appear next to their own, marked as cover.
  const extra = myCovers.filter((c) => !listed.some((s) => s.id === c.id) && (!campusId || c.campus_id === campusId));
  const sessions: SessionRow[] = [...listed, ...extra].sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
  const markOf = (id: string): Mark | undefined => {
    const own = myCovers.find((c) => c.id === id);
    const by = (covers.get(id) ?? []).map((c) => c.cover_name);
    return own || by.length ? { forName: own?.absent_name, by, open: !!own?.can_open_register, coverOnly: extra.some((c) => c.id === id) } : undefined;
  };
  const sessionCampuses = new Set(sessions.map((s) => s.campus_id));
  const weekHolidays = holidays.filter(
    (h) => h.date >= weekStart && h.date <= weekEnd && (h.campus_id === null || (campusId ? h.campus_id === campusId : staffView ? scope === null || scope.includes(h.campus_id) : sessionCampuses.has(h.campus_id))),
  );
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const workingDays = ctx.institution.working_days?.length ? ctx.institution.working_days : [1, 2, 3, 4, 5];
  const visibleDays = days.filter((d) => workingDays.includes(isoWeekday(d)) || sessions.some((s) => s.date === d));
  const q = (d: string) => `${base}/timetable?date=${d}${campusId ? `&campus=${campusId}` : ""}`;
  const L = labeler(ctx.institution, t);
  const managers = !staffView && sessions.length === 0 && ctx.roles.has("teacher") ? await listScheduleManagers(ctx) : [];

  // Only the hours that are used, and at least five of them, so a short day isn't mostly empty.
  const startMin = Math.min(...sessions.map((s) => Math.floor(minutes(s.start_time) / 60) * 60));
  const endMin = Math.max(startMin + 5 * 60, ...sessions.map((s) => Math.ceil(minutes(s.end_time) / 60) * 60));
  const PX = Math.min(2, Math.max(1.2, 600 / (endMin - startMin))); // pixels per minute
  const hours = sessions.length ? Array.from({ length: (endMin - startMin) / 60 }, (_, i) => startMin / 60 + i) : [];
  const now = nowTimeInTz(ctx.institution.timezone);
  const nowMin = minutes(now);

  const todayLink = (
    <Link href={`${base}/timetable${campusId ? `?campus=${campusId}` : ""}`} className={buttonClass("secondary", "sm")} aria-current={date === ctx.today ? "date" : undefined}>
      {t("common.today")}
    </Link>
  );

  const empty =
    sessions.length === 0 ? (
      <EmptyState
        icon={CalendarOff}
        title={t("academics.timetable.empty")}
        body={
          ctx.roles.has("teacher") && !staffView ? (
            <>
              {t("academics.timetable.teacherEmpty", { educator: L.label("educator") })}
              {managers.length > 0 && (
                <span className="mt-2 block">
                  {t("academics.timetable.whoCanAssign")}{" "}
                  <strong className="font-medium text-ink">{managers.map((m) => `${m.name} (${t(`role.${m.role}`)})`).join(", ")}</strong>
                </span>
              )}
            </>
          ) : staffView ? (
            can(ctx, "academics.manage") ? (
              t("academics.timetable.staffEmpty")
            ) : (
              t("academics.timetable.staffEmptyView")
            )
          ) : (
            t("academics.timetable.selfEmpty")
          )
        }
        actions={
          staffView && can(ctx, "academics.manage") ? (
            <Link href={`${base}/classes`} className={buttonClass("primary")}>
              {listName(ctx.institution, t, "classes")}
            </Link>
          ) : undefined
        }
      />
    ) : null;

  return (
    <>
      <PageHeader
        title={t("nav.timetable")}
        description={staffView ? t("academics.timetable.staffIntro") : t("academics.timetable.mineIntro")}
        actions={
          moduleEnabled(ctx, "integrations") && hasOwnTimetable(ctx) ? (
            <Link href={`${base}/integrations/calendar`} className={buttonClass("secondary")}>
              <CalendarPlus aria-hidden className="h-4 w-4" />
              {t("integrations.calendar.link")}
            </Link>
          ) : undefined
        }
      />

      {staffView && campuses.length > 1 && (
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
          <input type="hidden" name="date" value={date} />
          <div>
            <label htmlFor="tt-campus" className="mb-1 block text-sm font-medium">
              {t("label.campus")}
            </label>
            <select id="tt-campus" name="campus" defaultValue={campusId ?? ""} className={inputClass}>
              <option value="">{t("common.all")}</option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {t("common.filter")}
          </button>
        </form>
      )}

      {/* ── Desktop: weekly timetable ── */}
      <section className="hidden lg:block" aria-labelledby="week-h">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="week-h" className="text-base font-semibold">
            {t("academics.timetable.weekOf", { from: fmtDate(weekStart, locale, { day: "numeric", month: "short" }), to: fmtDate(weekEnd, locale, { day: "numeric", month: "short", year: "numeric" }) })}
          </h2>
          <div className="flex items-center gap-2">
            <Link href={q(addDays(weekStart, -7))} className={buttonClass("secondary", "sm")} aria-label={t("academics.timetable.prevWeek")}>
              <ChevronLeft aria-hidden className="h-4 w-4" />
            </Link>
            {todayLink}
            <Link href={q(addDays(weekStart, 7))} className={buttonClass("secondary", "sm")} aria-label={t("academics.timetable.nextWeek")}>
              <ChevronRight aria-hidden className="h-4 w-4" />
            </Link>
          </div>
        </div>
        {empty ? (
          <Card>{empty}</Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="grid" style={{ gridTemplateColumns: `3.5rem repeat(${visibleDays.length}, minmax(0, 1fr))` }}>
              <div className="border-b border-line bg-surface" />
              {visibleDays.map((d) => {
                const hol = weekHolidays.filter((h) => h.date === d);
                return (
                  <div key={d} className={cx("border-b border-l border-line px-2 py-2 text-sm", d === ctx.today ? "bg-brand-50" : "bg-surface")}>
                    <p className={cx("font-semibold", d === ctx.today && "text-brand-800")}>{fmtDate(d, locale, { weekday: "short", day: "numeric", month: "short" })}</p>
                    {hol.map((h) => (
                      <span key={h.id} className="mt-1 block">
                        <Badge tone="warn" icon={CalendarOff}>
                          {h.name}
                        </Badge>
                      </span>
                    ))}
                  </div>
                );
              })}
              <div className="relative" style={{ height: (endMin - startMin) * PX }} aria-hidden>
                {hours.map((h, i) => (
                  <span key={h} className={cx("absolute right-1.5 text-xs tabular-nums text-ink-muted", i ? "-translate-y-1/2" : "top-1")} style={i ? { top: (h * 60 - startMin) * PX } : undefined}>
                    {String(h).padStart(2, "0")}:00
                  </span>
                ))}
              </div>
              {visibleDays.map((d) => {
                const list = sessions.filter((s) => s.date === d);
                return (
                  <div key={d} className={cx("relative border-l border-line", d === ctx.today && "bg-brand-50/40")} style={{ height: (endMin - startMin) * PX }}>
                    {hours.slice(1).map((h) => (
                      <div key={h} aria-hidden className="absolute inset-x-0 border-t border-dashed border-line" style={{ top: (h * 60 - startMin) * PX }} />
                    ))}
                    {d === ctx.today && nowMin >= startMin && nowMin <= endMin && (
                      <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-brand-600" style={{ top: (nowMin - startMin) * PX }}>
                        <span className="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-brand-600" />
                      </div>
                    )}
                    <h3 className="sr-only">{fmtDate(d, locale, { weekday: "long", day: "numeric", month: "long" })}</h3>
                    <ul>
                      {lanes(list).map(({ s, lane, lanes: n }) => (
                        <li key={s.id} className="absolute p-0.5" style={{ top: (minutes(s.start_time) - startMin) * PX, height: Math.max(48, (minutes(s.end_time) - minutes(s.start_time)) * PX), left: `${(lane / n) * 100}%`, width: `${100 / n}%` }}>
                          <WeekBlock s={s} ctx={ctx} t={t} base={base} locale={locale} mark={markOf(s.id)} narrow={n > 2} />
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </Card>
        )}
      </section>

      {/* ── Phones and tablets: one day at a time, swipe for the next ── */}
      <section className="lg:hidden" aria-label={t("nav.timetable")}>
        <DayPager
          key={`${weekStart} ${date} ${campusId ?? ""}`}
          today={ctx.today}
          start={date}
          label={t("nav.timetable")}
          prev={{ href: q(addDays(date, -7)), label: t("academics.timetable.prevWeek") }}
          next={{ href: q(addDays(date, 7)), label: t("academics.timetable.nextWeek") }}
          days={days.map((d) => ({
            date: d,
            short: fmtDate(d, locale, { weekday: "short" }),
            full: fmtDate(d, locale, { weekday: "long", day: "numeric", month: "long" }),
            href: q(d),
            busy: sessions.some((s) => s.date === d && s.status !== "cancelled"),
          }))}
          panels={days.map((d) => {
            const list = sessions.filter((s) => s.date === d);
            return (
              <div key={d}>
                {weekHolidays
                  .filter((h) => h.date === d)
                  .map((h) => (
                    <p key={h.id} className="mb-3">
                      <Badge tone="warn" icon={CalendarOff}>
                        {t("academics.timetable.holiday", { name: h.name })}
                      </Badge>
                    </p>
                  ))}
                {empty ? (
                  <Card>{empty}</Card>
                ) : list.length === 0 ? (
                  <Card>
                    <EmptyState icon={CalendarOff} title={t("academics.timetable.noneThisDay")} />
                  </Card>
                ) : (
                  <ul className="space-y-3">
                    {list.map((s) => (
                      <li key={s.id}>
                        <DayCard s={s} ctx={ctx} t={t} base={base} mark={markOf(s.id)} current={d === ctx.today && s.status !== "cancelled" && hm(s.start_time) <= now && now < hm(s.end_time)} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        />
        {!days.includes(ctx.today) && <div className="mt-4 flex justify-center">{todayLink}</div>}
      </section>
    </>
  );
}

interface SessionProps {
  s: SessionRow;
  ctx: WorkspaceCtx;
  t: TFn;
  base: string;
  mark?: Mark;
}

const titleOf = (s: SessionRow) => sessionTitle({ section_name: s.section_name, course_name: s.course_code ?? s.course_name });

function SessionStatus({ s, t }: Pick<SessionProps, "s" | "t">) {
  if (s.status === "cancelled")
    return (
      <Badge tone="danger" icon={Ban}>
        {t("academics.sessions.cancelled")}
      </Badge>
    );
  if (s.register_status === "submitted")
    return (
      <Badge tone="ok" icon={CheckCircle2}>
        {t("academics.sessions.submitted")}
      </Badge>
    );
  if (s.register_status === "draft")
    return (
      <Badge tone="warn" icon={FileText}>
        {t("academics.sessions.draft")}
      </Badge>
    );
  return null;
}

/** Who, where and why, one line each. */
function SessionFacts({ s, t, mark }: Pick<SessionProps, "s" | "t" | "mark">) {
  // "Cover for …" already names the absent teacher.
  const teachers = mark?.coverOnly ? [] : s.teachers;
  const line = "flex items-start gap-2 break-words text-sm text-ink-muted";
  return (
    <>
      {mark && <CoverMark coverFor={mark.forName ? [mark.forName] : undefined} coveredBy={mark.by} t={t} className="flex items-start gap-2 break-words text-sm font-medium text-brand-800" />}
      {teachers.length > 0 && (
        <p className={line}>
          <UserRound aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          {teachers.join(", ")}
        </p>
      )}
      {s.room_name && (
        <p className={line}>
          <MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          {s.room_name}
        </p>
      )}
      {s.status === "cancelled" && s.cancel_reason && <p className="break-words text-sm text-ink-muted">{t("academics.timetable.reason", { reason: s.cancel_reason })}</p>}
    </>
  );
}

// A teacher opens the classes they teach; their own child's class is only shown.
const canOpenClass = (ctx: WorkspaceCtx, sectionId: string, mark?: Mark) =>
  can(ctx, "academics.view") && !mark?.coverOnly && (!onlyTeacherAcademics(ctx) || ctx.teachingSectionIds.includes(sectionId));

/** The register and the class page, for people who may open them. */
function SessionActions({ s, ctx, t, base, mark, className, registerOnly }: SessionProps & { className?: string; registerOnly?: boolean }) {
  const mine = (ctx.teachingSectionIds.includes(s.section_id) && can(ctx, "attendance.take")) || !!mark?.open;
  const register = s.status !== "cancelled" && s.date <= ctx.today && (mine || (can(ctx, "attendance.view") && !mark?.coverOnly));
  const take = mine && s.register_status !== "submitted";
  const section = !registerOnly && canOpenClass(ctx, s.section_id, mark);
  if (!register && !section) return null;
  return (
    <div className={cx("flex flex-wrap gap-2", className)}>
      {register && (
        <Link href={`${base}/attendance/${s.id}`} className={buttonClass(take ? "primary" : "secondary", "sm", "min-h-11 flex-1 whitespace-nowrap")}>
          <ClipboardCheck aria-hidden className="h-4 w-4" />
          {t(take ? "academics.sessions.takeAttendance" : "academics.sessions.openRegister")}
        </Link>
      )}
      {section && (
        <Link href={`${base}/classes/${s.section_id}`} className={buttonClass("secondary", "sm", "min-h-11 flex-1 whitespace-nowrap")}>
          <BookOpen aria-hidden className="h-4 w-4" />
          {t("academics.timetable.openClass")}
        </Link>
      )}
    </div>
  );
}

/** Week view: the name and the time. Everything else is in the panel it opens. */
function WeekBlock({ locale, narrow, ...p }: SessionProps & { locale: string; narrow: boolean }) {
  const { s, t, mark } = p;
  const cancelled = s.status === "cancelled";
  const Icon = cancelled ? Ban : s.register_status === "submitted" ? CheckCircle2 : mark ? UserRoundCheck : null;
  const time = `${hm(s.start_time)}–${hm(s.end_time)}`;
  return (
    <Peek
      label={[titleOf(s), time, cancelled && t("academics.sessions.cancelled"), s.register_status === "submitted" && t("academics.sessions.submitted")].filter(Boolean).join(", ")}
      className="block h-full w-full rounded-lg text-left"
      block={
        <span
          data-hue={hueOf(s.section_name)}
          className={cx("flex h-full flex-col overflow-hidden rounded-lg border-l-4 px-1.5 py-1 hover:brightness-95 dark:hover:brightness-125", cancelled ? "border-line bg-surface-2 text-ink-muted line-through" : "border-hue bg-hue-50 text-hue-ink")}
        >
          <span className="break-words text-[13px] font-semibold leading-tight">{narrow ? classMark(s.section_name) : titleOf(s)}</span>
          <span className="flex items-center gap-1 text-xs leading-tight tabular-nums">
            {hm(s.start_time)}
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
          </span>
        </span>
      }
    >
      <div className="flex items-start gap-4">
        <ClassTile name={s.section_name} size="lg" />
        <div className="min-w-0 space-y-1">
          <h2 className="break-words text-lg font-semibold leading-snug text-heading">{titleOf(s)}</h2>
          <p className="tabular-nums text-ink">
            {fmtDate(s.date, locale, { weekday: "long", day: "numeric", month: "long" })}, {time}
          </p>
          <SessionStatus s={s} t={t} />
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <SessionFacts s={s} t={t} mark={mark} />
      </div>
      <SessionActions {...p} className="mt-5" />
    </Peek>
  );
}

/** Phones: a card with the time beside it. */
function DayCard({ current, ...p }: SessionProps & { current: boolean }) {
  const { s, t, mark, ctx, base } = p;
  const cancelled = s.status === "cancelled";
  return (
    <article className="flex gap-3">
      <p className={cx("w-12 shrink-0 pt-3 text-right tabular-nums", cancelled && "line-through")}>
        <span className="block font-semibold leading-tight text-ink">{hm(s.start_time)}</span>
        <span className="block text-sm text-ink-muted">{hm(s.end_time)}</span>
      </p>
      <div data-hue={hueOf(s.section_name)} className={cx("min-w-0 flex-1 rounded-2xl border-l-4 px-4 py-3", cancelled ? "border-line bg-surface-2" : "border-hue bg-hue-50", current && "ring-2 ring-hue")}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={cx("break-words text-lg font-semibold leading-snug", cancelled ? "text-ink-muted line-through" : "text-hue-ink")}>
            {canOpenClass(ctx, s.section_id, mark) ? (
              <Link href={`${base}/classes/${s.section_id}`} className="inline-flex min-h-8 items-center gap-1 hover:underline">
                {titleOf(s)}
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0" />
              </Link>
            ) : (
              titleOf(s)
            )}
          </h3>
          {current && <Badge tone="brand">{t("home.now")}</Badge>}
          <SessionStatus s={s} t={t} />
        </div>
        <div className="mt-1 space-y-1">
          <SessionFacts s={s} t={t} mark={mark} />
        </div>
        <SessionActions {...p} registerOnly className="mt-3" />
      </div>
    </article>
  );
}
