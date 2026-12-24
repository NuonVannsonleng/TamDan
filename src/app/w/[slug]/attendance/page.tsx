import Link from "next/link";
import { ClipboardList, Lock } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { WeekStrip } from "@/components/week-strip";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { sessionsOn } from "@/server/services/attendance";
import { listCampuses } from "@/server/services/campuses";
import { addDays, isIsoDate, startOfWeek } from "@/lib/dates";
import { intlLocale } from "@/lib/i18n";
import { fmtDate, isUuid } from "./format";
import { SessionCard } from "./session-card";
import { OfflineCard } from "./offline-card";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("attendance.list.title") };
}

type Search = { date?: string; campus?: string; state?: string; mine?: string };

export default async function RegistersPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Search> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}`;

  if (!moduleEnabled(ctx, "attendance"))
    return (
      <>
        <PageHeader title={t("attendance.list.title")} />
        <Alert tone="info">{t("attendance.list.moduleOff")}</Alert>
      </>
    );

  const viewAll = can(ctx, "attendance.view");
  const isTeacher = can(ctx, "attendance.take");
  if (!viewAll && !isTeacher)
    return (
      <>
        <PageHeader title={t("attendance.list.title")} />
        <Card>
          <EmptyState icon={Lock} title={t("attendance.list.noAccess")} body={t("attendance.list.noAccessBody")} actions={<LinkButton href={base}>{t("nav.home")}</LinkButton>} />
        </Card>
      </>
    );

  const date = isIsoDate(sp.date) ? sp.date : ctx.today;
  const state = sp.state === "submitted" || sp.state === "missing" ? sp.state : "all";
  const mine = !viewAll || sp.mine === "1";
  const campuses = viewAll ? (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "attendance.view", c.id)) : [];
  const campus = viewAll && isUuid(sp.campus) && campuses.some((c) => c.id === sp.campus) ? sp.campus : "";

  const all = await sessionsOn(ctx, date, { mine, campusId: campus || undefined });
  const sessions = all.filter((s) =>
    state === "submitted" ? s.status === "scheduled" && s.register_status === "submitted" : state === "missing" ? s.status === "scheduled" && s.register_status !== "submitted" : true,
  );

  const q = (over: Partial<Record<keyof Search, string>>) => {
    const p = new URLSearchParams();
    const v = { date, campus, state: state === "all" ? "" : state, mine: viewAll && mine ? "1" : "", ...over };
    for (const [k, val] of Object.entries(v)) if (val) p.set(k, val);
    const s = p.toString();
    return `${base}/attendance${s ? `?${s}` : ""}`;
  };
  const submittedCount = all.filter((s) => s.status === "scheduled" && s.register_status === "submitted").length;
  const scheduledCount = all.filter((s) => s.status === "scheduled").length;

  return (
    <>
      <PageHeader title={t("attendance.list.title")} description={t("attendance.list.intro")} />

      <div className="mb-2">
        <WeekStrip
          label={t("attendance.list.date")}
          selected={date}
          today={ctx.today}
          prev={{ href: q({ date: addDays(date, -7) }), label: t("academics.timetable.prevWeek") }}
          next={{ href: q({ date: addDays(date, 7) }), label: t("academics.timetable.nextWeek") }}
          days={Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date), i)).map((d) => ({
            date: d,
            short: new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)),
            full: fmtDate(locale, d, "full"),
            href: q({ date: d }),
          }))}
        />
      </div>

      {/* Filters (plain GET form: works without JavaScript) */}
      <details className="mb-3" open={state !== "all" || !!campus || (viewAll && sp.mine === "1")}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-lg text-sm font-medium text-brand-700">{t("attendance.list.filters")}</summary>
        <form method="get" action={`${base}/attendance`} aria-label={t("attendance.list.filters")} className="mt-1 grid grid-cols-1 gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:grid-cols-2 lg:grid-cols-[auto_1fr_1fr_1fr_auto] lg:items-end">
          <div>
            <label htmlFor="f-date" className="mb-1 block text-sm font-medium text-ink">
              {t("attendance.list.date")}
            </label>
            <input id="f-date" type="date" name="date" defaultValue={date} className={inputClass} />
          </div>
          <div>
            <label htmlFor="f-state" className="mb-1 block text-sm font-medium text-ink">
              {t("attendance.list.state")}
            </label>
            <select id="f-state" name="state" defaultValue={state === "all" ? "" : state} className={inputClass}>
              <option value="">{t("attendance.list.stateAll")}</option>
              <option value="submitted">{t("attendance.list.stateSubmitted")}</option>
              <option value="missing">{t("attendance.list.stateMissing")}</option>
            </select>
          </div>
          {viewAll && campuses.length > 1 ? (
            <div>
              <label htmlFor="f-campus" className="mb-1 block text-sm font-medium text-ink">
                {t("attendance.list.campus")}
              </label>
              <select id="f-campus" name="campus" defaultValue={campus} className={inputClass}>
                <option value="">{t("attendance.list.allCampuses")}</option>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="hidden lg:block" />
          )}
          {viewAll && isTeacher ? (
            <div>
              <label htmlFor="f-mine" className="mb-1 block text-sm font-medium text-ink">
                {t("attendance.list.scope")}
              </label>
              <select id="f-mine" name="mine" defaultValue={mine ? "1" : ""} className={inputClass}>
                <option value="">{t("attendance.list.scopeAll")}</option>
                <option value="1">{t("attendance.list.scopeMine")}</option>
              </select>
            </div>
          ) : (
            <div className="hidden lg:block" />
          )}
          <button type="submit" className={buttonClass("primary", "md")}>
            {t("attendance.list.show")}
          </button>
        </form>
      </details>

      {isTeacher && date === ctx.today && (
        <OfflineCard
          slug={slug}
          userId={ctx.user.id}
          institutionId={ctx.institution.id}
          timezone={ctx.institution.timezone}
          enabled={moduleEnabled(ctx, "offlineAttendance")}
          teaches={ctx.teachingSectionIds.length > 0 || all.some((s) => s.can_take)}
        />
      )}

      {date > ctx.today && isTeacher && !viewAll && (
        <Alert tone="info" className="mb-4">
          {t("attendance.list.futureNote")}
        </Alert>
      )}

      <Card>
        <CardHeader
          title={fmtDate(locale, date, "long")}
          description={
            scheduledCount
              ? `${t("attendance.list.count", { count: sessions.length })} · ${t("attendance.today.registersProgress", { submitted: submittedCount, total: scheduledCount })}`
              : undefined
          }
        />
        {sessions.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={t("attendance.list.empty")}
            body={!viewAll ? t("attendance.list.emptyTeacher") : t("attendance.list.emptyBody")}
            actions={
              date !== ctx.today ? (
                <LinkButton href={q({ date: ctx.today, state: "" })} variant="secondary">
                  {t("attendance.list.goToday")}
                </LinkButton>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {sessions.map((s) => (
              <SessionCard key={s.id} s={s} base={base} t={t} showCampus={viewAll && campuses.length > 1} />
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
