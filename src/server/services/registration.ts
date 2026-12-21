// Course registration (spec section 8): prerequisites, add/drop windows with credit limits,
// learner self-service add/drop and staff overrides.
// Every add and drop is a dated enrollment row (never deleted) plus a registration_events row.
// Window times are stored as timestamptz; staff enter local date-times in the institution's
// time zone. Prerequisite checks read only current ('final') course_results rows.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCampus, assertModule, can, campusScope, ctxTx, type WorkspaceCtx } from "../access/context";
import { round2 } from "@/lib/grading";
import { audit } from "./audit";

const uuid = z.string().uuid();
const reqText = (max: number) => z.string().trim().min(1, "v.required").max(max).transform((v) => v.normalize("NFC"));

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

// ───────────── Time zone helpers ─────────────

const LOCAL_DT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function tzOffsetMs(tz: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const m = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+m.year, +m.month - 1, +m.day, +m.hour, +m.minute, +m.second);
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** "YYYY-MM-DDTHH:mm" in the institution's time zone → instant. */
export function zonedLocalToDate(local: string, tz: string): Date {
  const m = LOCAL_DT.exec(local);
  if (!m) throw new Error("bad local date-time");
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = guess - tzOffsetMs(tz, guess);
  t = guess - tzOffsetMs(tz, t);
  return new Date(t);
}

/** Instant → "YYYY-MM-DDTHH:mm" in the institution's time zone (for datetime-local inputs). */
export function dateToZonedLocal(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(d);
  const m = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${m.year}-${m.month}-${m.day}T${m.hour}:${m.minute}`;
}

const localDt = z.string().trim().regex(LOCAL_DT, "v.invalid");

// ───────────── Types ─────────────

/** One failed check. `key` is an i18n key; `vars` fill its placeholders (weekday is 1–7). */
export interface Reason {
  code:
    | "not_student"
    | "inactive"
    | "no_window"
    | "add_not_open"
    | "add_closed"
    | "drop_closed"
    | "archived"
    | "not_in_period"
    | "no_course"
    | "full"
    | "prerequisite"
    | "prerequisite_min"
    | "clash"
    | "already_registered"
    | "duplicate_course"
    | "over_max"
    | "under_min";
  key: string;
  vars?: Record<string, string | number>;
}

export type WindowPhase = "upcoming" | "open" | "drop_only" | "closed";

export interface WindowRow {
  id: string;
  period_id: string;
  period_name: string;
  period_kind: string;
  period_start: string;
  period_end: string;
  opens_at: Date;
  add_closes_at: Date;
  drop_closes_at: Date;
  min_credits: number | null;
  max_credits: number | null;
  phase: WindowPhase;
  addOpen: boolean;
  dropOpen: boolean;
}

export interface MeetingTime {
  weekday: number;
  start: string;
  end: string;
}

export interface OfferedSection {
  id: string;
  name: string;
  course_id: string;
  course_code: string | null;
  course_name: string;
  credits: number;
  capacity: number | null;
  enrolled: number;
  seats_left: number | null;
  teachers: string[];
  meetings: MeetingTime[];
  registered: boolean;
  enrollment_id: string | null;
  reasons: Reason[];
}

export interface MyRegistration {
  enrollment_id: string;
  section_id: string;
  section_name: string;
  course_code: string | null;
  course_name: string | null;
  credits: number;
  start_date: string;
  meetings: MeetingTime[];
}

// ───────────── Shared SQL helpers ─────────────

const WINDOW_SELECT = `
  select w.id, w.period_id, ap.name as period_name, ap.kind as period_kind, ap.start_date as period_start, ap.end_date as period_end,
         w.opens_at, w.add_closes_at, w.drop_closes_at, w.min_credits::float8 as min_credits, w.max_credits::float8 as max_credits
    from registration_windows w join academic_periods ap on ap.id = w.period_id`;

function withPhase(w: Omit<WindowRow, "phase" | "addOpen" | "dropOpen">, now = new Date()): WindowRow {
  const t = now.getTime();
  const opens = new Date(w.opens_at).getTime();
  const addOpen = t >= opens && t < new Date(w.add_closes_at).getTime();
  const dropOpen = t >= opens && t < new Date(w.drop_closes_at).getTime();
  const phase: WindowPhase = t < opens ? "upcoming" : addOpen ? "open" : dropOpen ? "drop_only" : "closed";
  return { ...w, phase, addOpen, dropOpen };
}

/**
 * A registration that still holds a seat on a date: open, or ending later and not dropped or
 * transferred. A drop ends the row today, so it frees the seat and the credits at once.
 */
const active = (e: string, d: string) => `(${e}.end_date is null or (${e}.end_date >= ${d} and ${e}.status not in ('withdrawn','transferred')))`;

/** Sections that belong to a period: the period itself or its sub-periods. */
const inPeriod = (s: string, p: string) => `(${s}.period_id = ${p} or ${s}.period_id in (select id from academic_periods where parent_id = ${p}))`;

/** The registration window that governs a section: its own period's, else the parent period's. */
async function windowForSection(tx: Queryable, sectionId: string): Promise<WindowRow | null> {
  const w = await one<Omit<WindowRow, "phase" | "addOpen" | "dropOpen">>(
    tx,
    `${WINDOW_SELECT}
      join sections s on s.id = $1
     where w.period_id = s.period_id or w.period_id = (select parent_id from academic_periods where id = s.period_id)
     order by (w.period_id = s.period_id) desc limit 1`,
    [sectionId],
  );
  return w ? withPhase(w) : null;
}

async function meetingsFor(tx: Queryable, sectionIds: string[], onDate: string): Promise<Map<string, MeetingTime[]>> {
  const out = new Map<string, MeetingTime[]>();
  if (!sectionIds.length) return out;
  const rows = await many<{ section_id: string; weekday: number; start: string; end: string }>(
    tx,
    `select section_id, weekday, start_time as start, end_time as "end" from meeting_rules
      where section_id = any($1::uuid[]) and (valid_to is null or valid_to >= $2) order by weekday, start_time`,
    [sectionIds, onDate],
  );
  for (const r of rows) {
    const list = out.get(r.section_id) ?? [];
    list.push({ weekday: r.weekday, start: r.start.slice(0, 5), end: r.end.slice(0, 5) });
    out.set(r.section_id, list);
  }
  return out;
}

/** The first day a new registration in this section takes effect: today, or the section's start. */
async function startDateFor(tx: Queryable, sectionId: string, today: string): Promise<string> {
  const r = await one<{ lo: string | null }>(
    tx,
    "select coalesce(s.start_date, ap.start_date) as lo from sections s left join academic_periods ap on ap.id = s.period_id where s.id=$1",
    [sectionId],
  );
  return r?.lo && r.lo > today ? r.lo : today;
}

/** Credits a learner currently carries in a period (active registrations in sections with a course). */
async function creditsInPeriod(tx: Queryable, personId: string, periodId: string, onDate: string, excludeEnrollmentId?: string): Promise<number> {
  const r = await one<{ n: number }>(
    tx,
    `select coalesce(sum(coalesce(co.credits, 0)), 0)::float8 as n
       from enrollments e join sections s on s.id = e.section_id join courses co on co.id = s.course_id
      where e.person_id = $1 and ${active("e", "$3")} and ${inPeriod("s", "$2")}
        and ($4::uuid is null or e.id <> $4)`,
    [personId, periodId, onDate, excludeEnrollmentId ?? null],
  );
  return round2(r?.n ?? 0);
}

const fmtNum = (n: number) => String(round2(n));

/**
 * Evaluate every add check for one learner and section. Returns the failed checks (empty = may add).
 * With `skipWindow` the window phase is not checked (staff preview of an override).
 */
async function evaluateAdd(tx: Queryable, personId: string, sectionId: string, today: string, opts: { skipWindow?: boolean } = {}): Promise<{ reasons: Reason[]; window: WindowRow | null; startDate: string }> {
  const reasons: Reason[] = [];
  const sec = await one<{
    id: string;
    name: string;
    archived_at: Date | null;
    course_id: string | null;
    course_code: string | null;
    course_name: string | null;
    credits: number | null;
    capacity: number | null;
    campus_id: string;
  }>(
    tx,
    `select s.id, s.name, s.archived_at, s.course_id, co.code as course_code, co.name as course_name, co.credits::float8 as credits, s.capacity, s.campus_id
       from sections s left join courses co on co.id = s.course_id where s.id = $1`,
    [sectionId],
  );
  if (!sec) throw notFound();
  const window = await windowForSection(tx, sectionId);
  const startDate = await startDateFor(tx, sectionId, today);
  const sp = await one<{ status: string }>(tx, "select status from student_profiles where person_id=$1", [personId]);
  if (!sp) throw notFound();
  if (sp.status !== "active") reasons.push({ code: "inactive", key: "registration.reason.inactive" });
  if (sec.archived_at) reasons.push({ code: "archived", key: "registration.reason.archived" });
  if (!sec.course_id) reasons.push({ code: "no_course", key: "registration.reason.noCourse" });
  if (!window) reasons.push({ code: "no_window", key: "registration.reason.notInPeriod" });
  else if (!opts.skipWindow) {
    if (window.phase === "upcoming") reasons.push({ code: "add_not_open", key: "registration.reason.addNotOpen" });
    else if (!window.addOpen) reasons.push({ code: "add_closed", key: "registration.reason.addClosed" });
  }
  // Already in this section?
  const mine = await one(tx, `select 1 from enrollments e where e.person_id=$1 and e.section_id=$2 and ${active("e", "$3")}`, [personId, sectionId, startDate]);
  if (mine) reasons.push({ code: "already_registered", key: "registration.reason.alreadyRegistered" });
  // Capacity: active registrations on the start date.
  if (sec.capacity !== null) {
    const n = (await one<{ n: number }>(tx, `select count(*)::int as n from enrollments e where e.section_id=$1 and ${active("e", "$2")}`, [sectionId, startDate]))!.n;
    if (n >= sec.capacity && !mine) reasons.push({ code: "full", key: "registration.reason.full", vars: { capacity: sec.capacity } });
  }
  if (sec.course_id) {
    // Prerequisites: a passed current final result for each required course (and the minimum %).
    const prereqs = await many<{ requires_course_id: string; code: string | null; name: string; min_percent: number | null; best: number | null; passed_any: boolean }>(
      tx,
      `select cp.requires_course_id, rc.code, rc.name, cp.min_percent::float8 as min_percent,
              (select max(cr.percent)::float8 from course_results cr left join sections s2 on s2.id = cr.section_id
                where cr.person_id = $2 and cr.status = 'final' and cr.passed and coalesce(cr.course_id, s2.course_id) = cp.requires_course_id) as best,
              exists (select 1 from course_results cr left join sections s2 on s2.id = cr.section_id
                where cr.person_id = $2 and cr.status = 'final' and cr.passed and coalesce(cr.course_id, s2.course_id) = cp.requires_course_id) as passed_any
         from course_prerequisites cp join courses rc on rc.id = cp.requires_course_id
        where cp.course_id = $1 order by rc.code nulls last, rc.name`,
      [sec.course_id, personId],
    );
    for (const p of prereqs) {
      const label = p.code ? `${p.code} ${p.name}` : p.name;
      if (!p.passed_any) reasons.push({ code: "prerequisite", key: "registration.reason.prerequisite", vars: { course: label } });
      else if (p.min_percent !== null && (p.best === null || p.best < p.min_percent))
        reasons.push({ code: "prerequisite_min", key: "registration.reason.prerequisiteMin", vars: { course: label, min: fmtNum(p.min_percent) } });
    }
    if (window) {
      // Another section of the same course in this period.
      const dup = await one<{ name: string }>(
        tx,
        `select s.name from enrollments e join sections s on s.id = e.section_id
          where e.person_id = $1 and ${active("e", "$4")} and s.course_id = $2 and s.id <> $3 and ${inPeriod("s", "$5")} limit 1`,
        [personId, sec.course_id, sectionId, startDate, window.period_id],
      );
      if (dup) reasons.push({ code: "duplicate_course", key: "registration.reason.duplicateCourse", vars: { section: dup.name } });
      // Credit limit.
      if (window.max_credits !== null && !mine) {
        const current = await creditsInPeriod(tx, personId, window.period_id, startDate);
        const after = round2(current + (sec.credits ?? 0));
        if (after > window.max_credits) reasons.push({ code: "over_max", key: "registration.reason.overMax", vars: { max: fmtNum(window.max_credits), total: fmtNum(after) } });
      }
    }
  }
  // Timetable clash with the learner's other active sections whose dates overlap this one.
  const clash = await one<{ label: string; weekday: number; start: string }>(
    tx,
    `select coalesce(co2.code, s2.name) as label, m2.weekday, to_char(m2.start_time, 'HH24:MI') as start
       from meeting_rules m1
       join sections s1 on s1.id = m1.section_id left join academic_periods ap1 on ap1.id = s1.period_id
       join meeting_rules m2 on m2.weekday = m1.weekday and m2.start_time < m1.end_time and m1.start_time < m2.end_time and m2.section_id <> m1.section_id
       join enrollments e2 on e2.section_id = m2.section_id and e2.person_id = $2 and ${active("e2", "$3")}
       join sections s2 on s2.id = m2.section_id and s2.archived_at is null left join academic_periods ap2 on ap2.id = s2.period_id
       left join courses co2 on co2.id = s2.course_id
      where m1.section_id = $1
        and (m1.valid_to is null or m1.valid_to >= $3) and (m2.valid_to is null or m2.valid_to >= $3)
        and coalesce(m1.valid_from, '-infinity'::date) <= coalesce(m2.valid_to, 'infinity'::date)
        and coalesce(m2.valid_from, '-infinity'::date) <= coalesce(m1.valid_to, 'infinity'::date)
        and coalesce(s1.start_date, ap1.start_date, '-infinity'::date) <= coalesce(s2.end_date, ap2.end_date, 'infinity'::date)
        and coalesce(s2.start_date, ap2.start_date, '-infinity'::date) <= coalesce(s1.end_date, ap1.end_date, 'infinity'::date)
        and coalesce(s2.end_date, ap2.end_date, 'infinity'::date) >= $3
      order by m2.weekday, m2.start_time limit 1`,
    [sectionId, personId, startDate],
  );
  if (clash) reasons.push({ code: "clash", key: "registration.reason.clash", vars: { section: clash.label, weekday: clash.weekday, time: clash.start } });
  return { reasons, window, startDate };
}

// ───────────── Prerequisites ─────────────

function assertPrereqManager(ctx: WorkspaceCtx) {
  assertModule(ctx, "registration");
  if (!can(ctx, "registration.manage") && !can(ctx, "academics.manage")) throw forbidden();
}

export interface PrerequisiteRow {
  id: string;
  course_id: string;
  course_code: string | null;
  course_name: string;
  requires_course_id: string;
  requires_code: string | null;
  requires_name: string;
  min_percent: number | null;
}

export async function listPrerequisites(ctx: WorkspaceCtx): Promise<PrerequisiteRow[]> {
  assertPrereqManager(ctx);
  return ctxTx(ctx, (tx) =>
    many<PrerequisiteRow>(
      tx,
      `select cp.id, cp.course_id, c.code as course_code, c.name as course_name, cp.requires_course_id, rc.code as requires_code, rc.name as requires_name,
              cp.min_percent::float8 as min_percent
         from course_prerequisites cp join courses c on c.id = cp.course_id join courses rc on rc.id = cp.requires_course_id
        order by c.code nulls last, c.name, rc.code nulls last, rc.name`,
    ),
  );
}

const prereqSchema = z.object({
  courseId: uuid,
  requiresCourseId: uuid,
  minPercent: z
    .union([z.literal(""), z.null(), z.coerce.number().min(0, "v.invalid").max(100, "v.invalid")])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v)),
});

/** "Course X requires course Y" (optionally with a minimum %). Cycles (also long chains) are rejected. */
export async function addPrerequisite(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertPrereqManager(ctx);
  const d = parse(prereqSchema, input);
  if (d.courseId === d.requiresCourseId) throw invalid({ requiresCourseId: "registration.error.prereqSelf" });
  try {
    return await ctxTx(ctx, async (tx) => {
      const found = await many<{ id: string }>(tx, "select id from courses where id = any($1::uuid[]) and archived_at is null", [[d.courseId, d.requiresCourseId]]);
      if (found.length !== 2) throw notFound();
      // Serialize prerequisite edits so two concurrent additions cannot form a cycle together.
      await tx.query("select id from courses where id = any($1::uuid[]) order by id for update", [[d.courseId, d.requiresCourseId]]);
      // Would requiresCourseId (directly or through a chain) already require courseId?
      const cycle = await one(
        tx,
        `with recursive chain(cid) as (
            select requires_course_id from course_prerequisites where course_id = $1
            union
            select cp.requires_course_id from course_prerequisites cp join chain on cp.course_id = chain.cid
          ) select 1 from chain where cid = $2 limit 1`,
        [d.requiresCourseId, d.courseId],
      );
      if (cycle) throw conflict("registration.error.prereqCycle");
      const r = await one<{ id: string }>(
        tx,
        "insert into course_prerequisites (institution_id, course_id, requires_course_id, min_percent) values ($1,$2,$3,$4) returning id",
        [ctx.institution.id, d.courseId, d.requiresCourseId, d.minPercent],
      );
      await audit(tx, ctx.institution.id, "registration.prerequisite_added", "course", d.courseId, { requiresCourseId: d.requiresCourseId, minPercent: d.minPercent });
      return r!;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("registration.error.prereqExists");
    throw e;
  }
}

export async function removePrerequisite(ctx: WorkspaceCtx, id: string) {
  assertPrereqManager(ctx);
  if (!uuid.safeParse(id).success) throw notFound();
  await ctxTx(ctx, async (tx) => {
    const r = await one<{ course_id: string; requires_course_id: string }>(tx, "delete from course_prerequisites where id=$1 returning course_id, requires_course_id", [id]);
    if (!r) throw notFound();
    await audit(tx, ctx.institution.id, "registration.prerequisite_removed", "course", r.course_id, { requiresCourseId: r.requires_course_id });
  });
}

// ───────────── Windows ─────────────

export async function listWindows(ctx: WorkspaceCtx): Promise<WindowRow[]> {
  assertModule(ctx, "registration");
  if (!can(ctx, "registration.manage") && !ctx.isStudent) throw forbidden();
  const rows = await ctxTx(ctx, (tx) => many<Omit<WindowRow, "phase" | "addOpen" | "dropOpen">>(tx, `${WINDOW_SELECT} order by ap.start_date desc`));
  const now = new Date();
  return rows.map((w) => withPhase(w, now));
}

const creditField = z
  .union([z.literal(""), z.null(), z.coerce.number().min(0, "v.invalid").max(200, "v.invalid")])
  .optional()
  .transform((v) => (v === "" || v === undefined || v === null ? null : v));

const windowSchema = z
  .object({
    periodId: uuid,
    opensAt: localDt,
    addClosesAt: localDt,
    dropClosesAt: localDt,
    minCredits: creditField,
    maxCredits: creditField,
  })
  .refine((d) => d.addClosesAt > d.opensAt, { path: ["addClosesAt"], message: "registration.v.addAfterOpen" })
  .refine((d) => d.dropClosesAt >= d.opensAt, { path: ["dropClosesAt"], message: "registration.v.dropAfterOpen" })
  .refine((d) => d.minCredits === null || d.maxCredits === null || d.maxCredits >= d.minCredits, { path: ["maxCredits"], message: "registration.v.maxAboveMin" });

/** Create or replace the window of one academic period. Times are local to the institution. */
export async function saveWindow(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertModule(ctx, "registration");
  if (!can(ctx, "registration.manage")) throw forbidden();
  const d = parse(windowSchema, input);
  const tz = ctx.institution.timezone;
  const opens = zonedLocalToDate(d.opensAt, tz);
  const addCloses = zonedLocalToDate(d.addClosesAt, tz);
  const dropCloses = zonedLocalToDate(d.dropClosesAt, tz);
  return ctxTx(ctx, async (tx) => {
    const p = await one<{ id: string }>(tx, "select id from academic_periods where id=$1", [d.periodId]);
    if (!p) throw notFound();
    const r = await one<{ id: string; inserted: boolean }>(
      tx,
      `insert into registration_windows (institution_id, period_id, opens_at, add_closes_at, drop_closes_at, min_credits, max_credits, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (institution_id, period_id) do update set opens_at=excluded.opens_at, add_closes_at=excluded.add_closes_at,
         drop_closes_at=excluded.drop_closes_at, min_credits=excluded.min_credits, max_credits=excluded.max_credits
       returning id, (xmax = 0) as inserted`,
      [ctx.institution.id, d.periodId, opens, addCloses, dropCloses, d.minCredits, d.maxCredits, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, r!.inserted ? "registration.window_created" : "registration.window_updated", "academic_period", d.periodId, {
      opensAt: opens.toISOString(),
      addClosesAt: addCloses.toISOString(),
      dropClosesAt: dropCloses.toISOString(),
      minCredits: d.minCredits,
      maxCredits: d.maxCredits,
    });
    return { id: r!.id };
  });
}

// ───────────── Learner self-service ─────────────

function assertStudent(ctx: WorkspaceCtx) {
  assertModule(ctx, "registration");
  if (!ctx.isStudent) throw forbidden();
}

/** Pick the window to show: requested, else open, else upcoming soonest, else most recent. */
function pickWindow(windows: WindowRow[], periodId?: string): WindowRow | null {
  if (periodId) return windows.find((w) => w.period_id === periodId) ?? null;
  return (
    windows.find((w) => w.phase === "open") ??
    windows.find((w) => w.phase === "drop_only") ??
    [...windows].filter((w) => w.phase === "upcoming").sort((a, b) => +new Date(a.opens_at) - +new Date(b.opens_at))[0] ??
    windows[0] ??
    null
  );
}

export interface StudentRegistrationView {
  windows: WindowRow[];
  window: WindowRow | null;
  sections: OfferedSection[];
  mine: MyRegistration[];
  credits: number;
}

/** The learner's registration page: sections offered in the window's period with checks, own registrations and credits. */
export async function studentOverview(ctx: WorkspaceCtx, opts: { periodId?: string } = {}): Promise<StudentRegistrationView> {
  assertStudent(ctx);
  const windows = await listWindows(ctx);
  const window = pickWindow(windows, opts.periodId);
  if (!window) return { windows, window: null, sections: [], mine: [], credits: 0 };
  return ctxTx(ctx, async (tx) => {
    const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [ctx.personId]);
    if (!sp) throw forbidden();
    const offered = await many<Omit<OfferedSection, "meetings" | "registered" | "enrollment_id" | "reasons" | "seats_left"> & { enrolled: number }>(
      tx,
      `select s.id, s.name, s.course_id, co.code as course_code, co.name as course_name, coalesce(co.credits, 0)::float8 as credits, s.capacity,
              (select count(*)::int from enrollments e where e.section_id = s.id and ${active("e", "$3")}) as enrolled,
              coalesce((select array_agg(p.display_name order by ta.role, p.display_name) from teaching_assignments ta join people p on p.id = ta.person_id
                         where ta.section_id = s.id and (ta.end_date is null or ta.end_date >= $3)), '{}') as teachers
         from sections s join courses co on co.id = s.course_id
        where s.archived_at is null and s.campus_id = $2 and ${inPeriod("s", "$1")}
        order by co.code nulls last, co.name, s.name`,
      [window.period_id, sp.campus_id, ctx.today],
    );
    const mineRows = await many<Omit<MyRegistration, "meetings">>(
      tx,
      `select e.id as enrollment_id, s.id as section_id, s.name as section_name, co.code as course_code, co.name as course_name,
              coalesce(co.credits, 0)::float8 as credits, e.start_date
         from enrollments e join sections s on s.id = e.section_id left join courses co on co.id = s.course_id
        where e.person_id = $1 and ${active("e", "$3")} and ${inPeriod("s", "$2")}
        order by co.code nulls last, s.name`,
      [ctx.personId, window.period_id, ctx.today],
    );
    const meetings = await meetingsFor(tx, [...offered.map((s) => s.id), ...mineRows.map((m) => m.section_id)], ctx.today);
    const mineBySection = new Map(mineRows.map((m) => [m.section_id, m]));
    const sections: OfferedSection[] = [];
    for (const s of offered) {
      const reg = mineBySection.get(s.id);
      const { reasons } = reg ? { reasons: [] as Reason[] } : await evaluateAdd(tx, ctx.personId, s.id, ctx.today);
      sections.push({
        ...s,
        seats_left: s.capacity === null ? null : Math.max(0, s.capacity - s.enrolled),
        meetings: meetings.get(s.id) ?? [],
        registered: !!reg,
        enrollment_id: reg?.enrollment_id ?? null,
        reasons,
      });
    }
    const mine = mineRows.map((m) => ({ ...m, meetings: meetings.get(m.section_id) ?? [] }));
    const credits = round2(mine.reduce((a, m) => a + (m.credits ?? 0), 0));
    return { windows, window, sections, mine, credits };
  });
}

/**
 * Preview of the add checks, shown before the learner taps Add. A student previews for
 * themselves; registration staff may preview for a learner in their campus scope.
 */
export async function checkAdd(ctx: WorkspaceCtx, input: unknown): Promise<{ ok: boolean; reasons: Reason[] }> {
  assertModule(ctx, "registration");
  const d = parse(z.object({ sectionId: uuid, personId: uuid.optional() }), input);
  const personId = d.personId ?? ctx.personId;
  const self = ctx.isStudent && personId === ctx.personId;
  return ctxTx(ctx, async (tx) => {
    if (!self) {
      if (!can(ctx, "registration.manage")) throw forbidden();
      const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [personId]);
      if (!sp) throw notFound();
      assertCampus(ctx, "registration.manage", sp.campus_id);
    }
    const { reasons } = await evaluateAdd(tx, personId, d.sectionId, ctx.today, { skipWindow: !self });
    return { ok: reasons.length === 0, reasons };
  });
}

const requestKey = z.string().trim().min(8, "v.invalid").max(100);

/** Replay of an earlier request with the same key (a double tap or a retry after a lost response). */
async function replay(tx: Queryable, key: string, personId: string, actions: string[]): Promise<{ enrollmentId: string | null } | null> {
  const ev = await one<{ person_id: string; action: string; enrollment_id: string | null }>(
    tx,
    "select person_id, action, enrollment_id from registration_events where request_key=$1",
    [key],
  );
  if (!ev) return null;
  if (ev.person_id !== personId || !actions.includes(ev.action)) throw conflict("registration.error.keyReused");
  return { enrollmentId: ev.enrollment_id };
}

/** Run a keyed write; when a concurrent request with the same key won, return its result. */
async function keyed<T>(ctx: WorkspaceCtx, key: string, personId: string, actions: string[], fn: () => Promise<T>, fromReplay: (r: { enrollmentId: string | null }) => T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e, "registration_events_institution_id_request_key_key")) {
      const r = await ctxTx(ctx, (tx) => replay(tx, key, personId, actions));
      if (r) return fromReplay(r);
    }
    if (isUniqueViolation(e, "enrollments_open_uq")) throw conflict("registration.reason.alreadyRegistered");
    throw e;
  }
}

/** Learner adds a section while the add window is open and every check passes. */
export async function addSection(ctx: WorkspaceCtx, input: unknown): Promise<{ enrollmentId: string; replayed: boolean }> {
  assertStudent(ctx);
  const d = parse(z.object({ sectionId: uuid, requestKey }), input);
  return keyed(
    ctx,
    d.requestKey,
    ctx.personId,
    ["add"],
    () =>
      ctxTx(ctx, async (tx) => {
        const prior = await replay(tx, d.requestKey, ctx.personId, ["add"]);
        if (prior) return { enrollmentId: prior.enrollmentId!, replayed: true };
        // Lock the section (seat count) and the learner (credit total) so concurrent adds serialize.
        // Learners register only for sections at their own campus.
        const locked = await one(
          tx,
          "select s.id from sections s join student_profiles sp on sp.person_id = $2 and sp.campus_id = s.campus_id where s.id = $1 for update of s",
          [d.sectionId, ctx.personId],
        );
        if (!locked) throw notFound();
        await tx.query("select person_id from student_profiles where person_id=$1 for update", [ctx.personId]);
        const { reasons, startDate } = await evaluateAdd(tx, ctx.personId, d.sectionId, ctx.today);
        if (reasons.length) throw new AppError("conflict", "registration.error.cannotAdd", undefined, { reasons });
        const e = await one<{ id: string }>(
          tx,
          "insert into enrollments (institution_id, person_id, section_id, start_date, created_by) values ($1,$2,$3,$4,$5) returning id",
          [ctx.institution.id, ctx.personId, d.sectionId, startDate, ctx.user.id],
        );
        await tx.query(
          "insert into registration_events (institution_id, person_id, section_id, action, enrollment_id, by_user, request_key) values ($1,$2,$3,'add',$4,$5,$6)",
          [ctx.institution.id, ctx.personId, d.sectionId, e!.id, ctx.user.id, d.requestKey],
        );
        await audit(tx, ctx.institution.id, "registration.added", "section", d.sectionId, { enrollmentId: e!.id });
        return { enrollmentId: e!.id, replayed: false };
      }),
    (r) => ({ enrollmentId: r.enrollmentId!, replayed: true }),
  );
}

/** Learner drops a section while the drop window is open, unless that takes them below the minimum credits. */
export async function dropSection(ctx: WorkspaceCtx, input: unknown): Promise<{ enrollmentId: string; replayed: boolean }> {
  assertStudent(ctx);
  const d = parse(z.object({ enrollmentId: uuid, requestKey }), input);
  return keyed(
    ctx,
    d.requestKey,
    ctx.personId,
    ["drop"],
    () =>
      ctxTx(ctx, async (tx) => {
        const prior = await replay(tx, d.requestKey, ctx.personId, ["drop"]);
        if (prior) return { enrollmentId: prior.enrollmentId!, replayed: true };
        await tx.query("select person_id from student_profiles where person_id=$1 for update", [ctx.personId]);
        const e = await one<{ id: string; person_id: string; section_id: string; end_date: string | null }>(
          tx,
          "select id, person_id, section_id, end_date from enrollments where id=$1 for update",
          [d.enrollmentId],
        );
        // Another learner's enrollment is reported as not found.
        if (!e || e.person_id !== ctx.personId) throw notFound();
        if (e.end_date !== null) throw conflict("registration.error.notRegistered");
        const w = await windowForSection(tx, e.section_id);
        if (!w) throw new AppError("conflict", "registration.error.cannotDrop", undefined, { reasons: [{ code: "no_window", key: "registration.reason.notInPeriod" }] });
        const reasons: Reason[] = [];
        if (w.phase === "upcoming") reasons.push({ code: "add_not_open", key: "registration.reason.dropNotOpen" });
        else if (!w.dropOpen) reasons.push({ code: "drop_closed", key: "registration.reason.dropClosed" });
        if (w.min_credits !== null) {
          const after = await creditsInPeriod(tx, ctx.personId, w.period_id, ctx.today, e.id);
          if (after < w.min_credits) reasons.push({ code: "under_min", key: "registration.reason.underMin", vars: { min: fmtNum(w.min_credits), total: fmtNum(after) } });
        }
        if (reasons.length) throw new AppError("conflict", "registration.error.cannotDrop", undefined, { reasons });
        await closeEnrollment(tx, e.id, ctx.today);
        await tx.query(
          "insert into registration_events (institution_id, person_id, section_id, action, enrollment_id, by_user, request_key) values ($1,$2,$3,'drop',$4,$5,$6)",
          [ctx.institution.id, ctx.personId, e.section_id, e.id, ctx.user.id, d.requestKey],
        );
        await audit(tx, ctx.institution.id, "registration.dropped", "section", e.section_id, { enrollmentId: e.id });
        return { enrollmentId: e.id, replayed: false };
      }),
    (r) => ({ enrollmentId: r.enrollmentId!, replayed: true }),
  );
}

/** End an enrollment today (or the day before it starts, when it has not started yet). */
async function closeEnrollment(tx: Queryable, enrollmentId: string, today: string) {
  await tx.query(
    "update enrollments set end_date = greatest(start_date - 1, $2::date), status = 'withdrawn', end_reason = 'dropped' where id = $1",
    [enrollmentId, today],
  );
}

// ───────────── Staff overrides and roster ─────────────

function assertManager(ctx: WorkspaceCtx) {
  assertModule(ctx, "registration");
  if (!can(ctx, "registration.manage")) throw forbidden();
}

const overrideAddSchema = z.object({ personId: uuid, sectionId: uuid, reason: reqText(500), requestKey: requestKey.optional() });

/**
 * Staff add outside the window or past a failed check. A reason is required; the failed checks
 * are kept in the audit record. Section and learner must be in the staff member's campus scope.
 */
export async function overrideAdd(ctx: WorkspaceCtx, input: unknown): Promise<{ enrollmentId: string; overridden: Reason[] }> {
  assertManager(ctx);
  const d = parse(overrideAddSchema, input);
  const run = () =>
    ctxTx(ctx, async (tx) => {
      if (d.requestKey) {
        const prior = await replay(tx, d.requestKey, d.personId, ["override_add"]);
        if (prior) return { enrollmentId: prior.enrollmentId!, overridden: [] as Reason[] };
      }
      const sec = await one<{ campus_id: string; archived_at: Date | null }>(tx, "select campus_id, archived_at from sections where id=$1 for update", [d.sectionId]);
      if (!sec) throw notFound();
      const sp = await one<{ campus_id: string; status: string }>(tx, "select campus_id, status from student_profiles where person_id=$1 for update", [d.personId]);
      if (!sp) throw notFound();
      assertCampus(ctx, "registration.manage", sec.campus_id);
      assertCampus(ctx, "registration.manage", sp.campus_id);
      if (sec.archived_at) throw conflict("registration.reason.archived");
      if (sp.status !== "active") throw conflict("registration.reason.inactive");
      const { reasons, startDate } = await evaluateAdd(tx, d.personId, d.sectionId, ctx.today);
      if (reasons.some((r) => r.code === "already_registered")) throw conflict("registration.reason.alreadyRegistered");
      const e = await one<{ id: string }>(
        tx,
        "insert into enrollments (institution_id, person_id, section_id, start_date, created_by) values ($1,$2,$3,$4,$5) returning id",
        [ctx.institution.id, d.personId, d.sectionId, startDate, ctx.user.id],
      );
      await tx.query(
        "insert into registration_events (institution_id, person_id, section_id, action, enrollment_id, reason, by_user, request_key) values ($1,$2,$3,'override_add',$4,$5,$6,$7)",
        [ctx.institution.id, d.personId, d.sectionId, e!.id, d.reason, ctx.user.id, d.requestKey ?? null],
      );
      await audit(tx, ctx.institution.id, "registration.override_add", "section", d.sectionId, {
        personId: d.personId,
        enrollmentId: e!.id,
        overridden: reasons.map((r) => r.code),
      });
      return { enrollmentId: e!.id, overridden: reasons };
    });
  return d.requestKey ? keyed(ctx, d.requestKey, d.personId, ["override_add"], run, (r) => ({ enrollmentId: r.enrollmentId!, overridden: [] })) : run().catch((e) => {
    if (isUniqueViolation(e, "enrollments_open_uq")) throw conflict("registration.reason.alreadyRegistered");
    throw e;
  });
}

/** Staff drop outside the window or below the credit minimum, with a required reason. */
export async function overrideDrop(ctx: WorkspaceCtx, input: unknown): Promise<{ enrollmentId: string }> {
  assertManager(ctx);
  const d = parse(z.object({ enrollmentId: uuid, reason: reqText(500) }), input);
  return ctxTx(ctx, async (tx) => {
    const e = await one<{ id: string; person_id: string; section_id: string; end_date: string | null; section_campus: string; student_campus: string }>(
      tx,
      `select e.id, e.person_id, e.section_id, e.end_date, s.campus_id as section_campus, sp.campus_id as student_campus
         from enrollments e join sections s on s.id = e.section_id join student_profiles sp on sp.person_id = e.person_id
        where e.id = $1 for update of e`,
      [d.enrollmentId],
    );
    if (!e) throw notFound();
    assertCampus(ctx, "registration.manage", e.section_campus);
    assertCampus(ctx, "registration.manage", e.student_campus);
    if (e.end_date !== null) throw conflict("registration.error.notRegistered");
    await closeEnrollment(tx, e.id, ctx.today);
    await tx.query(
      "insert into registration_events (institution_id, person_id, section_id, action, enrollment_id, reason, by_user) values ($1,$2,$3,'override_drop',$4,$5,$6)",
      [ctx.institution.id, e.person_id, e.section_id, e.id, d.reason, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "registration.override_drop", "section", e.section_id, { personId: e.person_id, enrollmentId: e.id });
    return { enrollmentId: e.id };
  });
}

export interface RosterSection {
  id: string;
  name: string;
  campus_name: string;
  course_code: string | null;
  course_name: string | null;
  credits: number;
  capacity: number | null;
  students: { enrollment_id: string; person_id: string; student_number: string; display_name: string; start_date: string }[];
}

export interface RegistrationEventRow {
  id: string;
  action: string;
  created_at: Date;
  reason: string | null;
  section_name: string;
  student_number: string;
  display_name: string;
  by_name: string | null;
}

/** Staff view of a window: registrations per section (campus scope) and recent events. */
export async function windowRoster(ctx: WorkspaceCtx, windowId: string): Promise<{ window: WindowRow; sections: RosterSection[]; events: RegistrationEventRow[] }> {
  assertManager(ctx);
  if (!uuid.safeParse(windowId).success) throw notFound();
  const scope = campusScope(ctx, "registration.manage");
  return ctxTx(ctx, async (tx) => {
    const w = await one<Omit<WindowRow, "phase" | "addOpen" | "dropOpen">>(tx, `${WINDOW_SELECT} where w.id = $1`, [windowId]);
    if (!w) throw notFound();
    const sections = await many<RosterSection>(
      tx,
      `select s.id, s.name, c.name as campus_name, co.code as course_code, co.name as course_name, coalesce(co.credits, 0)::float8 as credits, s.capacity,
              coalesce((select json_agg(json_build_object('enrollment_id', e.id, 'person_id', e.person_id, 'student_number', sp.student_number,
                                                          'display_name', p.display_name, 'start_date', e.start_date) order by p.display_name)
                          from enrollments e join student_profiles sp on sp.person_id = e.person_id join people p on p.id = e.person_id
                         where e.section_id = s.id and ${active("e", "$2")}), '[]') as students
         from sections s join campuses c on c.id = s.campus_id left join courses co on co.id = s.course_id
        where s.archived_at is null and s.course_id is not null and ${inPeriod("s", "$1")} and ($3::uuid[] is null or s.campus_id = any($3::uuid[]))
        order by co.code nulls last, s.name`,
      [w.period_id, ctx.today, scope],
    );
    const events = await many<RegistrationEventRow>(
      tx,
      `select ev.id, ev.action, ev.created_at, ev.reason, s.name as section_name, sp.student_number, p.display_name, u.display_name as by_name
         from registration_events ev join sections s on s.id = ev.section_id join student_profiles sp on sp.person_id = ev.person_id
         join people p on p.id = ev.person_id left join users u on u.id = ev.by_user
        where ${inPeriod("s", "$1")} and ($2::uuid[] is null or s.campus_id = any($2::uuid[]))
        order by ev.created_at desc limit 50`,
      [w.period_id, scope],
    );
    return { window: withPhase(w), sections, events };
  });
}

/** Active learners a registration manager may override for (campus scope), for the override form. */
export async function overrideCandidates(ctx: WorkspaceCtx, q?: string): Promise<{ person_id: string; student_number: string; display_name: string }[]> {
  assertManager(ctx);
  const scope = campusScope(ctx, "registration.manage");
  const term = q?.trim() ? `%${q.trim().normalize("NFC").toLowerCase().replace(/[\\%_]/g, "\\$&")}%` : null;
  return ctxTx(ctx, (tx) =>
    many(
      tx,
      `select sp.person_id, sp.student_number, p.display_name from student_profiles sp join people p on p.id = sp.person_id
        where sp.status = 'active' and ($1::uuid[] is null or sp.campus_id = any($1::uuid[]))
          and ($2::text is null or lower(p.display_name) like $2 or lower(sp.student_number) like $2)
        order by p.display_name limit 200`,
      [scope, term],
    ),
  );
}

/** True when the caller may open the staff registration screens. */
export function canManageRegistration(ctx: WorkspaceCtx): boolean {
  return can(ctx, "registration.manage") || can(ctx, "academics.manage");
}
