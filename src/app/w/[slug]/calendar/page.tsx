import Link from "next/link";
import { BookOpen, CalendarDays, CalendarOff, DoorOpen, GraduationCap, Lock, Archive } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th, cx } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, campusScope, moduleEnabled } from "@/server/access/context";
import { listCourses, listHolidays, listPeriods, listPrograms, listRooms } from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { intlLocale, type TFn } from "@/lib/i18n";
import { fmtDate, firstParam, labeler, periodTree } from "../classes/labels";
import { closePeriodAction, removeHolidayAction } from "./actions";
import { CourseForm, HolidayForm, PeriodForm, ProgramForm, RoomForm } from "./client";

export const metadata = { title: "Calendar" };

const TABS = ["periods", "programs", "courses", "rooms", "holidays"] as const;
type Tab = (typeof TABS)[number];
type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function CalendarPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}`;
  if (!can(ctx, "academics.manage") || !moduleEnabled(ctx, "academics")) {
    return (
      <>
        <PageHeader title={t("nav.calendar")} />
        <Card>
          <EmptyState
            icon={Lock}
            title={moduleEnabled(ctx, "academics") ? t("academics.noManage") : t("error.moduleDisabled")}
            body={moduleEnabled(ctx, "academics") ? t("academics.noManageBody") : undefined}
            actions={<LinkButton href={`${base}/timetable`} variant="secondary">{t("nav.timetable")}</LinkButton>}
          />
        </Card>
      </>
    );
  }
  const tabParam = firstParam(sp.tab) as Tab | undefined;
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : "periods";
  const L = labeler(ctx.institution, t);
  const tpl = L.tpl;
  const tabLabel: Record<Tab, string> = {
    periods: t("academics.calendar.tabPeriods", { year: L.label("year"), term: L.label("term") }),
    programs: L.label("program"),
    courses: L.label("course"),
    rooms: t("academics.rooms.title"),
    holidays: t("academics.holidays.title"),
  };
  const scope = campusScope(ctx, "academics.manage");
  const allCampuses = await listCampuses(ctx);
  const campuses = allCampuses.filter((c) => scope === null || scope.includes(c.id));

  let body: React.ReactNode;
  if (tab === "periods") {
    const periods = await listPeriods(ctx);
    const tree = periodTree(periods);
    const subLabels = {
      term: tpl.subPeriodKind === "term" ? L.label("term") : t("label.term"),
      semester: tpl.subPeriodKind === "semester" ? L.label("term") : t("label.semester"),
    };
    const [y, m] = ctx.today.split("-").map(Number);
    const sy = m >= 8 ? y : y - 1;
    body = (
      <>
        <Card className="mb-5">
          <CardHeader title={tabLabel.periods} description={t("academics.periods.closeExplain")} />
          {tree.length === 0 ? (
            <EmptyState icon={CalendarDays} title={t("academics.periods.empty")} body={t("academics.periods.emptyBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {tree.map(({ period: p, children }) => (
                <li key={p.id} className="px-4 py-3 sm:px-5">
                  <PeriodRow p={p} slug={slug} t={t} locale={locale} top />
                  {children.length > 0 && (
                    <ul className="mt-2 space-y-2 border-l-2 border-line pl-4">
                      {children.map((c) => (
                        <li key={c.id}>
                          <PeriodRow p={c} slug={slug} t={t} locale={locale} />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title={t("academics.periods.new")} description={tpl.topPeriodKind === "intake" ? t("academics.periods.intakeHint") : undefined} />
          <div className="p-4 sm:p-5">
            <PeriodForm
              slug={slug}
              resetOnSuccess
              subLabels={subLabels}
              kindOptions={[
                { value: "year", label: t("label.academicYear") },
                { value: "intake", label: t("label.intake") },
                { value: "term", label: t("label.term") },
                { value: "semester", label: t("label.semester") },
              ]}
              parentOptions={tree.filter((x) => x.period.status !== "closed").map((x) => ({ value: x.period.id, label: x.period.name }))}
              defaults={
                tpl.topPeriodKind === "intake"
                  ? { name: "", kind: "intake", startDate: ctx.today, endDate: "", split: false, termCount: 2, subKind: "term" }
                  : {
                      name: `${sy + 1}–${sy + 2}`,
                      kind: "year",
                      startDate: `${sy + 1}-09-01`,
                      endDate: `${sy + 2}-07-31`,
                      split: true,
                      termCount: tpl.subPeriodKind === "semester" ? 2 : 3,
                      subKind: tpl.subPeriodKind === "semester" ? "semester" : "term",
                    }
              }
            />
          </div>
        </Card>
      </>
    );
  } else if (tab === "programs") {
    const programs = await listPrograms(ctx);
    body = (
      <Card>
        <CardHeader title={L.label("program")} description={t("academics.programs.hint", { program: L.label("program") })} />
        {programs.length === 0 ? (
          <EmptyState icon={GraduationCap} title={t("academics.programs.empty", { program: L.label("program") })} />
        ) : (
          <ul className="divide-y divide-line">
            {programs.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
                <span className="font-medium">{p.name}</span>
                {p.code && <span className="font-mono text-xs text-ink-muted">{p.code}</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-line p-4 sm:p-5">
          <ProgramForm slug={slug} kind={tpl.programKind} label={L.label("program")} />
        </div>
      </Card>
    );
  } else if (tab === "courses") {
    const [courses, programs] = await Promise.all([listCourses(ctx), listPrograms(ctx)]);
    body = (
      <Card>
        <CardHeader title={L.label("course")} description={t("academics.courses.hint", { course: L.label("course"), section: L.label("section") })} />
        {courses.length === 0 ? (
          <EmptyState icon={BookOpen} title={t("academics.courses.empty", { course: L.label("course") })} />
        ) : (
          <Table caption={L.label("course")}>
            <thead>
              <tr>
                <Th>{t("academics.form.courseCode")}</Th>
                <Th>{t("common.name")}</Th>
                {tpl.usesCredits && <Th className="text-right">{t("academics.form.credits")}</Th>}
                <Th>{L.label("program")}</Th>
              </tr>
            </thead>
            <tbody>
              {courses.map((c) => (
                <tr key={c.id}>
                  <Td className="font-mono text-xs">{c.code ?? "—"}</Td>
                  <Td className="font-medium">{c.name}</Td>
                  {tpl.usesCredits && <Td className="text-right tabular-nums">{c.credits !== null ? Number(c.credits) : "—"}</Td>}
                  <Td>{c.program_name ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <div className="border-t border-line p-4 sm:p-5">
          <CourseForm slug={slug} label={L.label("course")} programLabel={L.label("program")} usesCredits={tpl.usesCredits} programs={programs.map((p) => ({ value: p.id, label: p.name }))} />
        </div>
      </Card>
    );
  } else if (tab === "rooms") {
    const rooms = (await listRooms(ctx)).filter((r) => scope === null || scope.includes(r.campus_id));
    body = (
      <Card>
        <CardHeader title={t("academics.rooms.title")} description={t("academics.rooms.hint")} />
        {rooms.length === 0 ? (
          <EmptyState icon={DoorOpen} title={t("academics.rooms.empty")} />
        ) : (
          <ul className="divide-y divide-line">
            {rooms.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
                <span>
                  <span className="font-medium">{r.name}</span>
                  {campuses.length > 1 && <span className="ml-2 text-sm text-ink-muted">{r.campus_name}</span>}
                </span>
                <span className="text-sm text-ink-muted">{r.capacity ? t("academics.rooms.seats", { n: r.capacity }) : "—"}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-line p-4 sm:p-5">
          <RoomForm slug={slug} campuses={campuses.map((c) => ({ value: c.id, label: c.name }))} />
        </div>
      </Card>
    );
  } else {
    const holidays = await listHolidays(ctx);
    const campusName = new Map(allCampuses.map((c) => [c.id, c.name]));
    const upcoming = holidays.filter((h) => h.date >= ctx.today);
    const past = holidays.filter((h) => h.date < ctx.today).reverse();
    const row = (h: (typeof holidays)[number]) => (
      <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
        <span className="min-w-0">
          <span className="font-medium">{h.name}</span>
          <span className="ml-2 text-sm text-ink-muted">
            {fmtDate(h.date, locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · {h.campus_id ? campusName.get(h.campus_id) : t("common.wholeInstitution")}
          </span>
        </span>
        {(h.campus_id ? scope === null || scope.includes(h.campus_id) : scope === null) && (
          <ActionButton action={removeHolidayAction} hidden={{ slug, id: h.id }} variant="ghost" confirm={t("academics.holidays.removeConfirm")}>
            {t("common.remove")}
          </ActionButton>
        )}
      </li>
    );
    body = (
      <Card>
        <CardHeader title={t("academics.holidays.title")} description={t("academics.holidays.hint")} />
        {holidays.length === 0 ? (
          <EmptyState icon={CalendarOff} title={t("academics.holidays.empty")} />
        ) : (
          <>
            {upcoming.length > 0 ? <ul className="divide-y divide-line">{upcoming.map(row)}</ul> : <p className="px-4 py-3 text-sm text-ink-muted sm:px-5">{t("academics.holidays.noneUpcoming")}</p>}
            {past.length > 0 && (
              <details className="border-t border-line">
                <summary className="min-h-11 cursor-pointer content-center px-4 text-sm font-medium sm:px-5">{t("academics.holidays.past", { n: past.length })}</summary>
                <ul className="divide-y divide-line">{past.map(row)}</ul>
              </details>
            )}
          </>
        )}
        <div className="border-t border-line p-4 sm:p-5">
          <HolidayForm slug={slug} campuses={campuses.map((c) => ({ value: c.id, label: c.name }))} wholeAllowed={scope === null} today={ctx.today} />
        </div>
      </Card>
    );
  }

  return (
    <>
      <PageHeader title={t("nav.calendar")} description={t("academics.calendar.intro")} />
      <nav aria-label={t("academics.calendar.tabs")} className="-mx-3 mb-5 overflow-x-auto px-3">
        <ul className="flex min-w-max gap-1 border-b border-line">
          {TABS.map((k) => (
            <li key={k}>
              <Link
                href={`${base}/calendar?tab=${k}`}
                aria-current={tab === k ? "page" : undefined}
                className={cx(
                  "inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium",
                  tab === k ? "border-brand-700 text-brand-800" : "border-transparent text-ink-muted hover:text-ink",
                )}
              >
                {tabLabel[k]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {body}
    </>
  );
}

function PeriodRow({
  p,
  slug,
  t,
  locale,
  top,
}: {
  p: { id: string; name: string; kind: string; start_date: string; end_date: string; status: string };
  slug: string;
  t: TFn;
  locale: string;
  top?: boolean;
}) {
  const closed = p.status === "closed";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className={top ? "font-semibold" : "font-medium"}>
          {p.name} <span className="text-xs font-normal text-ink-muted">· {t(`academics.periods.kinds.${p.kind}`)}</span>
        </p>
        <p className="text-sm text-ink-muted">
          {fmtDate(p.start_date, locale)} – {fmtDate(p.end_date, locale)}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {closed ? (
          <Badge icon={Archive}>{t("academics.periods.closed")}</Badge>
        ) : (
          <>
            <Badge tone="ok" icon={CalendarDays}>
              {t("academics.periods.open")}
            </Badge>
            <ActionButton action={closePeriodAction} hidden={{ slug, id: p.id }} variant="ghost" confirm={t("academics.periods.closeConfirm", { name: p.name })}>
              {t("academics.periods.close")}
            </ActionButton>
          </>
        )}
      </div>
    </div>
  );
}

