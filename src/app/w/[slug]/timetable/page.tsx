import Link from "next/link";
import { Ban, CalendarOff, CalendarPlus, CalendarX2, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, Clock, FileText, MapPin } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, buttonClass, cx } from "@/components/ui";
import { hueOf } from "@/lib/hues";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, campusScope, moduleEnabled, type WorkspaceCtx } from "@/server/access/context";
import { listHolidays, listScheduleManagers, listSessions, onlyTeacherAcademics, type SessionRow } from "@/server/services/academics";
import { hasOwnTimetable } from "@/server/services/calendar-feed";
import { listCampuses } from "@/server/services/campuses";
import { myCoverSessions, visibleCovers } from "@/server/services/cover";
import { addDays, isIsoDate, isoWeekday, startOfWeek } from "@/lib/dates";
import { intlLocale, type TFn } from "@/lib/i18n";
import { fmtDate, firstParam, hm, labeler } from "../classes/labels";
import { CoverMark } from "../attendance/session-card";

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

  const startMin = Math.min(7 * 60, ...sessions.map((s) => Math.floor(minutes(s.start_time) / 60) * 60));
  const endMin = Math.max(17 * 60, ...sessions.map((s) => Math.ceil(minutes(s.end_time) / 60) * 60));
  const PX = 1.2; // pixels per minute
  const hours = Array.from({ length: (endMin - startMin) / 60 + 1 }, (_, i) => startMin / 60 + i);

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
              {t("nav.classes")}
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
                {hours.slice(0, -1).map((h) => (
                  <span key={h} className="absolute right-1 -translate-y-1/2 text-[11px] tabular-nums text-ink-muted" style={{ top: (h * 60 - startMin) * PX }}>
                    {String(h).padStart(2, "0")}:00
                  </span>
                ))}
              </div>
              {visibleDays.map((d) => {
                const list = sessions.filter((s) => s.date === d);
                return (
                  <div key={d} className="relative border-l border-line" style={{ height: (endMin - startMin) * PX }}>
                    {hours.slice(1, -1).map((h) => (
                      <div key={h} aria-hidden className="absolute inset-x-0 border-t border-dashed border-line" style={{ top: (h * 60 - startMin) * PX }} />
                    ))}
                    <h3 className="sr-only">{fmtDate(d, locale, { weekday: "long", day: "numeric", month: "long" })}</h3>
                    <ul>
                      {lanes(list).map(({ s, lane, lanes: n }) => (
                        <li
                          key={s.id}
                          className="absolute p-0.5"
                          style={{ top: (minutes(s.start_time) - startMin) * PX, height: Math.max(blockMin(s, ctx, markOf(s.id)), (minutes(s.end_time) - minutes(s.start_time)) * PX), left: `${(lane / n) * 100}%`, width: `${100 / n}%` }}
                        >
                          <SessionBlock s={s} ctx={ctx} t={t} base={base} mark={markOf(s.id)} compact />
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

      {/* ── Phones and tablets: daily agenda ── */}
      <section className="lg:hidden" aria-labelledby="day-h">
        <div className="mb-3 flex items-center justify-between gap-2">
          <Link href={q(addDays(date, -1))} className={buttonClass("secondary", "sm")} aria-label={t("academics.timetable.prevDay")}>
            <ChevronLeft aria-hidden className="h-4 w-4" />
          </Link>
          <h2 id="day-h" className="text-center text-base font-semibold">
            {fmtDate(date, locale, { weekday: "long", day: "numeric", month: "long" })}
          </h2>
          <Link href={q(addDays(date, 1))} className={buttonClass("secondary", "sm")} aria-label={t("academics.timetable.nextDay")}>
            <ChevronRight aria-hidden className="h-4 w-4" />
          </Link>
        </div>
        {date !== ctx.today && <div className="mb-3 flex justify-center">{todayLink}</div>}
        {weekHolidays
          .filter((h) => h.date === date)
          .map((h) => (
            <p key={h.id} className="mb-3">
              <Badge tone="warn" icon={CalendarOff}>
                {t("academics.timetable.holiday", { name: h.name })}
              </Badge>
            </p>
          ))}
        {empty ? (
          <Card>{empty}</Card>
        ) : sessions.filter((s) => s.date === date).length === 0 ? (
          <Card>
            <EmptyState icon={CalendarOff} title={t("academics.timetable.noneThisDay")} />
          </Card>
        ) : (
          <ul className="space-y-2">
            {sessions
              .filter((s) => s.date === date)
              .map((s) => (
                <li key={s.id}>
                  <SessionBlock s={s} ctx={ctx} t={t} base={base} mark={markOf(s.id)} />
                </li>
              ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** Short sessions still get room for time, name, status and the register link. */
function blockMin(s: SessionRow, ctx: WorkspaceCtx, mark?: Mark) {
  const hasLink = s.status !== "cancelled" && s.date <= ctx.today && (mark?.open || (ctx.teachingSectionIds.includes(s.section_id) && can(ctx, "attendance.take")) || can(ctx, "attendance.view"));
  return (hasLink ? 86 : 58) + (s.register_status || s.status === "cancelled" ? 24 : 0) + (mark ? 26 : 0);
}

function SessionBlock({ s, ctx, t, base, compact, mark }: { s: SessionRow; ctx: WorkspaceCtx; t: TFn; base: string; compact?: boolean; mark?: Mark }) {
  const cancelled = s.status === "cancelled";
  const mine = (ctx.teachingSectionIds.includes(s.section_id) && can(ctx, "attendance.take")) || !!mark?.open;
  const canOpenSection = can(ctx, "academics.view") && !mark?.coverOnly;
  // "Cover for …" already names the absent teacher.
  const teachers = mark?.coverOnly ? [] : s.teachers;
  const attendance = !cancelled && s.date <= ctx.today && (mine || (can(ctx, "attendance.view") && !mark?.coverOnly));
  const title = s.course_code ? `${s.section_name} · ${s.course_code}` : s.section_name;
  const status = cancelled ? (
    <Badge tone="danger" icon={Ban}>
      {t("academics.sessions.cancelled")}
    </Badge>
  ) : s.register_status === "submitted" ? (
    <Badge tone="ok" icon={CheckCircle2}>
      {t("academics.sessions.submitted")}
    </Badge>
  ) : s.register_status === "draft" ? (
    <Badge tone="warn" icon={FileText}>
      {t("academics.sessions.draft")}
    </Badge>
  ) : null;
  return (
    <div
      data-hue={hueOf(s.section_name)}
      className={cx(
        "h-full overflow-hidden rounded-xl border-l-4 text-sm",
        cancelled ? "border-line bg-surface-2 text-ink-muted" : "border-hue bg-hue-50",
        compact ? "px-1.5 py-1" : "flex flex-wrap items-start justify-between gap-2 px-4 py-3",
      )}
    >
      <div className="min-w-0">
        <p className={cx("tabular-nums", compact ? "text-[11px]" : "text-xs text-ink-muted", cancelled && "line-through")}>
          <Clock aria-hidden className="mr-1 inline h-3 w-3" />
          {hm(s.start_time)}–{hm(s.end_time)}
        </p>
        {canOpenSection ? (
          <Link href={`${base}/classes/${s.section_id}`} className={cx("block min-h-6 truncate font-medium leading-6 hover:underline", cancelled ? "line-through" : "text-hue-ink")}>
            {title}
          </Link>
        ) : (
          <p className={cx("truncate font-medium", cancelled && "line-through")}>{title}</p>
        )}
        {!compact && s.course_name && <p className="text-xs text-ink-muted">{s.course_name}</p>}
        {mark && (
          <CoverMark
            coverFor={mark.forName ? [mark.forName] : undefined}
            coveredBy={mark.by}
            t={t}
            className={cx("flex items-start gap-1 font-medium text-hue-ink", compact ? "text-[11px]" : "text-xs")}
          />
        )}
        <p className={cx("truncate text-ink-muted", compact ? "text-[11px]" : "text-xs")}>
          {s.room_name && (
            <>
              <MapPin aria-hidden className="mr-0.5 inline h-3 w-3" />
              {s.room_name}
              {teachers.length > 0 && " · "}
            </>
          )}
          {teachers.join(", ")}
        </p>
        {cancelled && s.cancel_reason && <p className={cx("text-ink-muted", compact ? "truncate text-[11px]" : "text-xs")}>{t("academics.timetable.reason", { reason: s.cancel_reason })}</p>}
        {status && <div className="mt-1">{status}</div>}
      </div>
      {attendance && (
        <Link
          href={`${base}/attendance/${s.id}`}
          className={compact ? "mt-1 inline-flex min-h-6 items-center gap-1 text-[11px] font-medium text-hue-ink underline" : buttonClass(mine && s.register_status !== "submitted" ? "primary" : "secondary", "sm")}
        >
          <ClipboardCheck aria-hidden className={compact ? "h-3 w-3" : "h-4 w-4"} />
          {mine && s.register_status !== "submitted" ? t("academics.sessions.takeAttendance") : t("academics.sessions.openRegister")}
        </Link>
      )}
    </div>
  );
}
