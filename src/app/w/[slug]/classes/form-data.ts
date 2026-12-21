import "server-only";
import type { WorkspaceCtx } from "@/server/access/context";
import { can } from "@/server/access/context";
import type { TFn } from "@/lib/i18n";
import { listAssignableEducators, listCourses, listPeriods, listPrograms, listRooms } from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { campusScope } from "@/server/access/context";
import { SECTION_KINDS, currentPeriodId, labeler, periodOptions } from "./labels";
import type { SectionFormProps } from "./section-form";

/** Everything the section form needs, filtered to the caller's campus scope. */
export async function sectionFormProps(ctx: WorkspaceCtx, t: TFn, mode: "setup" | "new"): Promise<SectionFormProps> {
  const { tpl, label, kind } = labeler(ctx.institution, t);
  const scope = campusScope(ctx, "academics.manage");
  const [campuses, periods, programs, courses, rooms, educators] = await Promise.all([
    listCampuses(ctx),
    listPeriods(ctx),
    listPrograms(ctx),
    listCourses(ctx),
    listRooms(ctx),
    listAssignableEducators(ctx),
  ]);
  const workingDays = ctx.institution.working_days?.length ? ctx.institution.working_days : [1, 2, 3, 4, 5];
  const school = ctx.institution.type === "school";
  return {
    slug: ctx.institution.slug,
    mode,
    labels: {
      section: label(school ? "homeroom" : "section"),
      course: label("course"),
      program: label("program"),
      educator: label("educator"),
      period: tpl.subPeriodKind ? `${label("year")} / ${label("term")}` : label("year"),
      room: t("academics.rooms.room"),
    },
    kindOptions: SECTION_KINDS.map((k) => ({ value: k, label: kind(k) })),
    defaultKind: tpl.defaultSectionKind,
    campuses: campuses.filter((c) => scope === null || scope.includes(c.id)).map((c) => ({ id: c.id, name: c.name })),
    periods: periodOptions(periods.filter((p) => p.status !== "closed"), t("academics.periods.closed")),
    defaultPeriodId: currentPeriodId(periods, ctx.today, ctx.institution.type === "university"),
    programs,
    courses: courses.map((c) => ({ id: c.id, name: c.name, code: c.code })),
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, campus_id: r.campus_id })),
    educators: educators.map((e) => ({ person_id: e.person_id, name: e.name, job_title: e.job_title })),
    workingDays,
    defaultWeekdays: tpl.dailyRegister || ctx.institution.type === "vocational" ? workingDays : workingDays.filter((d) => d === 1 || d === 3).length ? [1, 3].filter((d) => workingDays.includes(d)) : [workingDays[0]],
    defaultTimes: school ? { start: "07:30", end: "11:30" } : ctx.institution.type === "vocational" ? { start: "08:00", end: "12:00" } : { start: "09:00", end: "10:30" },
    usesCredits: tpl.usesCredits,
    canCreateEmployee: can(ctx, "employees.create"),
    namePlaceholder: t(`academics.form.namePlaceholder.${ctx.institution.type}`),
    coursePlaceholder: t(`academics.form.coursePlaceholder.${ctx.institution.type}`),
  };
}
