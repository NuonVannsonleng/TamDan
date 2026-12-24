// The pieces of the home screen. What a person sees depends on their role; page.tsx decides.
import Link from "next/link";
import { BookOpenCheck, CalendarOff, Camera, CheckCircle2, ChevronRight, ClipboardCheck, ClipboardList, ClipboardX, HandCoins, Headset, LibraryBig, MapPin, PenLine, QrCode, Send, UserPlus, UserRoundX, Users, type LucideIcon } from "lucide-react";
import { Avatar, Card, CardHeader, LinkButton, cx } from "@/components/ui";
import { CountUp, DayBars, Ring } from "@/components/figures";
import { classMark, hueOf } from "@/lib/hues";
import { hhmm } from "@/lib/dates";
import type { Locale, TFn } from "@/lib/i18n";
import { intlLocale } from "@/lib/i18n";
import type { DirectorDashboard } from "@/server/services/dashboard";
import type { EventSummary } from "@/server/services/events";
import type { AttendanceDay, Todo } from "@/server/services/home";
import type { TodaySession } from "@/server/services/attendance";
import { pct } from "./attendance/rate";
import { fmtDate, fmtWeekdayDate } from "./attendance/format";
import { CoverMark, sessionTitle } from "./attendance/session-card";

export function HomeHeader({ name, today, now, t, locale }: { name: string; today: string; now: string; t: TFn; locale: Locale }) {
  const part = now < "12:00" ? "morning" : now < "17:00" ? "afternoon" : "evening";
  return (
    <header className="mb-5 flex items-center gap-4">
      <Avatar name={name} size="lg" className="max-sm:h-14 max-sm:w-14 max-sm:text-xl" />
      <div className="min-w-0">
        <h1 className="text-balance break-words text-2xl font-bold tracking-tight text-heading sm:text-[1.75rem] sm:leading-9">{t(`home.greeting.${part}`, { name })}</h1>
        <p className="mt-0.5 text-ink-muted">{fmtDate(locale, today, "full")}</p>
      </div>
    </header>
  );
}

const TODO: Record<Todo["key"], { Icon: LucideIcon; hue: number }> = {
  registers: { Icon: ClipboardX, hue: 5 },
  cover: { Icon: UserRoundX, hue: 5 },
  leave: { Icon: CalendarOff, hue: 6 },
  review: { Icon: BookOpenCheck, hue: 2 },
  publish: { Icon: Send, hue: 2 },
  admissions: { Icon: UserPlus, hue: 0 },
  khqr: { Icon: QrCode, hue: 5 },
  overdue: { Icon: HandCoins, hue: 5 },
  help: { Icon: Headset, hue: 1 },
  holds: { Icon: LibraryBig, hue: 6 },
  books: { Icon: LibraryBig, hue: 5 },
  assignments: { Icon: ClipboardList, hue: 1 },
};

export function TodoCard({ todos, base, t }: { todos: Todo[]; base: string; t: TFn }) {
  return (
    <Card aria-labelledby="todo-title">
      <h2 id="todo-title" className="px-4 pt-4 text-base font-semibold text-heading sm:px-5">
        {t("home.todoTitle")}
      </h2>
      {todos.length === 0 ? (
        <p className="flex items-center gap-3 px-4 pb-4 pt-2 text-ink sm:px-5">
          <CheckCircle2 aria-hidden className="h-6 w-6 shrink-0 animate-pop text-ok" />
          {t("home.allDone")}
        </p>
      ) : (
        <ul className="grid gap-x-2 p-2 sm:grid-cols-2 sm:p-3">
          {todos.map((x) => {
            const { Icon, hue } = TODO[x.key];
            return (
              <li key={x.key}>
                <Link href={`${base}${x.path}`} className="group flex min-h-16 items-center gap-3 rounded-xl px-2 py-2 hover:bg-surface-2">
                  <span data-hue={hue} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-hue-50 text-hue-ink">
                    <Icon aria-hidden className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1 text-pretty leading-snug text-ink">{x.count === 1 ? t(`home.todo.${x.key}One`) : t(`home.todo.${x.key}`, { count: x.count })}</span>
                  <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** The class a teacher is in or goes to next, with one button. */
export function NextClass({ s, now, base, t }: { s: TodaySession; now: string; base: string; t: TFn }) {
  const running = hhmm(s.start_time) <= now && now < hhmm(s.end_time);
  const over = hhmm(s.end_time) <= now;
  return (
    <section aria-labelledby="next-class" data-hue={hueOf(s.section_name)} className="avatar relative overflow-hidden rounded-2xl p-5 text-white card-shadow sm:p-6">
      <span aria-hidden className="pointer-events-none absolute -right-3 -top-8 select-none text-[9rem] font-black leading-none text-white/10">
        {classMark(s.section_name)}
      </span>
      <p className="relative font-medium">{t(running ? "home.next.now" : over ? "home.next.earlier" : "home.next.next")}</p>
      <h2 id="next-class" className="relative mt-1 text-balance break-words text-3xl font-bold tracking-tight">
        {sessionTitle(s)}
      </h2>
      <p className="relative mt-2 flex flex-wrap gap-x-5 gap-y-1">
        <span className="font-semibold tabular-nums">
          {hhmm(s.start_time)}–{hhmm(s.end_time)}
        </span>
        {s.room_name && (
          <span className="inline-flex items-center gap-1.5">
            <MapPin aria-hidden className="h-4 w-4" />
            {s.room_name}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <Users aria-hidden className="h-4 w-4" />
          {t("attendance.list.learners", { count: s.roster_size })}
        </span>
      </p>
      <CoverMark coverFor={s.cover_for} t={t} className="relative mt-2 flex items-start gap-1.5 font-medium" />
      <Link
        href={`${base}/attendance/${s.id}`}
        className="relative mt-5 inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-white px-6 text-lg font-semibold text-(--hue-deep) shadow-lg hover:bg-white/90 focus-visible:outline-white active:scale-[0.98] sm:w-auto"
      >
        <ClipboardCheck aria-hidden className="h-6 w-6" />
        {t(s.register_status === "draft" ? "attendance.list.continue" : "attendance.list.take")}
      </Link>
    </section>
  );
}

export function SchoolToday({ d, trend, attendance, base, today, t, locale }: { d: DirectorDashboard; trend: AttendanceDay[]; attendance: boolean; base: string; today: string; t: TFn; locale: Locale }) {
  const { submitted, total } = d.today;
  const last = trend[trend.length - 1];
  const day = (iso: string) => new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
  const people = [
    { label: t("attendance.dashboard.activeStudents"), n: d.activeStudents, href: `${base}/students?status=active` },
    { label: t("attendance.dashboard.activeEmployees"), n: d.activeEmployees, href: `${base}/employees?status=active` },
  ];
  return (
    <Card aria-labelledby="school-today">
      <CardHeader
        id="school-today"
        title={t("home.school.title")}
        actions={
          attendance ? (
            <LinkButton href={`${base}/dashboard`} variant="ghost" size="sm">
              {t("home.school.details")}
              <ChevronRight aria-hidden className="h-4 w-4" />
            </LinkButton>
          ) : undefined
        }
      />
      {attendance && (
        <div className="grid gap-6 p-4 sm:p-5 md:grid-cols-[auto_minmax(0,1fr)] md:gap-8">
          <div className="flex items-center gap-5 md:flex-col md:justify-center md:gap-3 md:text-center">
            <Ring value={total ? submitted / total : 0} tone={total > 0 && submitted === total ? "ok" : "brand"} label={t("attendance.today.registersProgress", { submitted, total })}>
              <span className="block text-3xl font-bold leading-none text-heading">
                <CountUp value={submitted} />
              </span>
              <span className="text-sm text-ink-muted">{t("home.school.of", { total })}</span>
            </Ring>
            <p className="max-w-40 text-sm text-ink-muted">{total ? t("home.school.registers") : t("home.school.noClasses")}</p>
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold text-ink">{t("home.school.absences")}</h3>
            {last ? (
              <>
                <p className="mb-3 text-sm text-ink-muted">{t("home.school.latest", { date: last.date === today ? t("nav.today") : fmtWeekdayDate(locale, last.date), rate: pct(last.eligible ? last.attended / last.eligible : null) })}</p>
                <DayBars
                  label={t("home.school.absences")}
                  days={trend.map((x) => ({
                    key: x.date,
                    value: x.absent,
                    short: day(x.date),
                    detail: t(x.absent === 1 ? "home.school.dayOne" : "home.school.day", { date: fmtWeekdayDate(locale, x.date), absent: x.absent, rate: pct(x.eligible ? x.attended / x.eligible : null) }),
                    href: `${base}/dashboard?date=${x.date}`,
                    current: x.date === last.date,
                  }))}
                />
              </>
            ) : (
              <p className="mt-2 text-sm text-ink-muted">{t("home.school.noTrend")}</p>
            )}
          </div>
        </div>
      )}
      <ul className={cx("grid grid-cols-2 divide-x divide-line", attendance && "border-t border-line")}>
        {people.map((p) => (
          <li key={p.href}>
            <Link href={p.href} className="block rounded-b-2xl px-4 py-3 hover:bg-surface sm:px-5">
              <span className="block text-xl font-bold text-heading">
                <CountUp value={p.n} />
              </span>
              <span className="text-sm text-ink-muted">{p.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Opens the composer. It looks like the field it leads to. */
export function ShareNews({ name, href, t }: { name: string; href: string; t: TFn }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-2xl border border-line bg-card p-3 card-shadow hover:border-brand-600 sm:px-4">
      <Avatar name={name} />
      <span className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-surface-2 px-4 text-ink-muted">
        <PenLine aria-hidden className="h-4 w-4 shrink-0" />
        <span className="truncate">{t("feed.share")}</span>
      </span>
      <Camera aria-hidden className="h-6 w-6 shrink-0 text-brand-700" />
    </Link>
  );
}

export function ComingUp({ events, base, t, locale }: { events: EventSummary[]; base: string; t: TFn; locale: Locale }) {
  const part = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale(locale), { ...o, timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
  return (
    <Card>
      <CardHeader
        title={t("home.events")}
        actions={
          <LinkButton href={`${base}/events`} variant="ghost" size="sm">
            {t("home.seeAll")}
          </LinkButton>
        }
      />
      <ul className="p-2">
        {events.map((e) => (
          <li key={e.id}>
            <Link href={`${base}/events/${e.id}`} className="flex items-center gap-3 rounded-xl p-2 hover:bg-surface-2">
              <span aria-hidden data-hue={hueOf(e.title)} className="flex min-h-12 w-12 shrink-0 flex-col items-center justify-center py-1 rounded-xl bg-hue-50 text-hue-ink">
                <span className="text-lg font-bold leading-none">{part(e.start_date, { day: "numeric" })}</span>
                <span className="mt-0.5 text-xs leading-tight">{part(e.start_date, { month: "short" })}</span>
              </span>
              <span className="min-w-0">
                <span className="block break-words font-medium leading-snug text-ink">{e.title}</span>
                <span className="block text-sm text-ink-muted">
                  <span className="sr-only">{fmtDate(locale, e.start_date, "long")} </span>
                  {[e.start_time && hhmm(e.start_time), e.location].filter(Boolean).join(", ")}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
