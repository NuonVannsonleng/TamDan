// Academic structure: periods, programs, courses, rooms, sections, teaching assignments,
// meeting rules, holidays and dated sessions. A course (English 101) is distinct from a scheduled
// section (English 101, Group B, Monday 09:00).
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { assertCan, assertCampus, can, campusScope, ctxTx, type WorkspaceCtx } from "../access/context";
import { addDays, isIsoDate, isoWeekday, daysBetween } from "@/lib/dates";
import { audit } from "./audit";
import { ROLE_PERMISSIONS } from "@/lib/permissions";

const uuid = z.string().uuid();
const optUuid = z
  .string()
  .uuid()
  .nullable()
  .optional()
  .or(z.literal("").transform(() => null));
const isoDate = z.string().refine(isIsoDate, "v.date");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, "v.invalid");

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

// ───────────── Periods ─────────────

export interface PeriodRow {
  id: string;
  parent_id: string | null;
  name: string;
  kind: string;
  start_date: string;
  end_date: string;
  status: string;
}

export async function listPeriods(ctx: WorkspaceCtx): Promise<PeriodRow[]> {
  return ctxTx(ctx, (tx) =>
    many<PeriodRow>(tx, "select id, parent_id, name, kind, start_date, end_date, status from academic_periods order by start_date desc, parent_id nulls first, start_date"),
  );
}

const periodSchema = z
  .object({
    name: z.string().trim().min(1, "v.required").max(80),
    kind: z.enum(["year", "term", "semester", "intake"]),
    startDate: isoDate,
    endDate: isoDate,
    parentId: optUuid,
    termCount: z.coerce.number().int().min(0).max(6).optional(),
    subKind: z.enum(["term", "semester"]).optional(),
  })
  .refine((d) => d.endDate >= d.startDate, { path: ["endDate"], message: "v.dateOrder" });

/** Create a period (year/intake), optionally split into evenly sized terms or semesters. */
export async function createPeriod(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "academics.manage");
  const d = parse(periodSchema, input);
  return ctxTx(ctx, async (tx) => {
    if (d.parentId) {
      const p = await one<PeriodRow>(tx, "select * from academic_periods where id=$1", [d.parentId]);
      if (!p) throw invalid({ parentId: "v.invalid" });
      if (d.startDate < p.start_date || d.endDate > p.end_date) throw invalid({ startDate: "v.invalid" });
    }
    const row = await one<{ id: string }>(
      tx,
      "insert into academic_periods (institution_id, parent_id, name, kind, start_date, end_date) values ($1,$2,$3,$4,$5,$6) returning id",
      [ctx.institution.id, d.parentId ?? null, d.name, d.kind, d.startDate, d.endDate],
    );
    const n = d.termCount ?? 0;
    if (n > 1) {
      const total = daysBetween(d.startDate, d.endDate) + 1;
      const sub = d.subKind ?? "term";
      for (let i = 0; i < n; i++) {
        const s = addDays(d.startDate, Math.floor((total * i) / n));
        const e = i === n - 1 ? d.endDate : addDays(d.startDate, Math.floor((total * (i + 1)) / n) - 1);
        await tx.query(
          "insert into academic_periods (institution_id, parent_id, name, kind, start_date, end_date) values ($1,$2,$3,$4,$5,$6)",
          [ctx.institution.id, row!.id, `${sub === "semester" ? "Semester" : "Term"} ${i + 1}`, sub, s, e],
        );
      }
    }
    await audit(tx, ctx.institution.id, "period.created", "academic_period", row!.id, { kind: d.kind });
    return row!;
  });
}

/**
 * Close a period. Open enrollments and teaching assignments in its sections end on the period's
 * last day. Nothing is deleted: every historical enrollment and attendance record is preserved.
 */
export async function closePeriod(ctx: WorkspaceCtx, periodId: string) {
  assertCan(ctx, "academics.manage");
  await ctxTx(ctx, async (tx) => {
    const p = await one<PeriodRow>(tx, "select * from academic_periods where id=$1 for update", [periodId]);
    if (!p) throw notFound();
    const ids = (await many<{ id: string }>(tx, "select id from academic_periods where id=$1 or parent_id=$1", [periodId])).map((r) => r.id);
    await tx.query(
      `update enrollments set end_date = greatest(start_date - 1, least($2::date, coalesce(end_date, $2::date))), status='completed', end_reason='period_closed'
        where end_date is null and section_id in (select id from sections where period_id = any($1::uuid[]))`,
      [ids, p.end_date],
    );
    await tx.query(
      `update teaching_assignments set end_date = greatest(start_date, $2::date), ended_reason='period_closed'
        where end_date is null and section_id in (select id from sections where period_id = any($1::uuid[]))`,
      [ids, p.end_date],
    );
    await tx.query("update academic_periods set status='closed' where id = any($1::uuid[])", [ids]);
    await audit(tx, ctx.institution.id, "period.closed", "academic_period", periodId, {});
  });
}

// ───────────── Programs, courses, rooms, departments ─────────────

export async function listPrograms(ctx: WorkspaceCtx) {
  return ctxTx(ctx, (tx) => many<{ id: string; name: string; code: string | null; kind: string }>(tx, "select id, name, code, kind from programs where archived_at is null order by name"));
}

export async function createProgram(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "academics.manage");
  const d = parse(z.object({ name: z.string().trim().min(1, "v.required").max(80), code: z.string().trim().max(20).optional(), kind: z.enum(["grade", "program", "trade", "level"]) }), input);
  return ctxTx(ctx, (tx) =>
    one<{ id: string }>(tx, "insert into programs (institution_id, name, code, kind) values ($1,$2,$3,$4) returning id", [ctx.institution.id, d.name, d.code || null, d.kind]),
  );
}

export async function listCourses(ctx: WorkspaceCtx) {
  return ctxTx(ctx, (tx) =>
    many<{ id: string; name: string; code: string | null; credits: string | null; program_id: string | null; program_name: string | null }>(
      tx,
      "select c.id, c.name, c.code, c.credits, c.program_id, p.name as program_name from courses c left join programs p on p.id=c.program_id where c.archived_at is null order by c.code nulls last, c.name",
    ),
  );
}

export async function createCourse(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "academics.manage");
  const d = parse(
    z.object({
      name: z.string().trim().min(1, "v.required").max(120),
      code: z.string().trim().max(20).optional(),
      credits: z.union([z.literal(""), z.coerce.number().min(0).max(60)]).optional(),
      programId: optUuid,
    }),
    input,
  );
  return ctxTx(ctx, (tx) =>
    one<{ id: string }>(tx, "insert into courses (institution_id, name, code, credits, program_id) values ($1,$2,$3,$4,$5) returning id", [
      ctx.institution.id,
      d.name,
      d.code || null,
      d.credits === "" || d.credits === undefined ? null : d.credits,
      d.programId ?? null,
    ]),
  );
}

export async function listRooms(ctx: WorkspaceCtx) {
  return ctxTx(ctx, (tx) =>
    many<{ id: string; name: string; capacity: number | null; campus_id: string; campus_name: string }>(
      tx,
      "select r.id, r.name, r.capacity, r.campus_id, c.name as campus_name from rooms r join campuses c on c.id=r.campus_id order by c.name, r.name",
    ),
  );
}

export async function createRoom(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "academics.manage");
  const d = parse(z.object({ name: z.string().trim().min(1, "v.required").max(60), campusId: uuid, capacity: z.union([z.literal(""), z.coerce.number().int().min(1)]).optional() }), input);
  assertCampus(ctx, "academics.manage", d.campusId);
  return ctxTx(ctx, (tx) =>
    one<{ id: string }>(tx, "insert into rooms (institution_id, campus_id, name, capacity) values ($1,$2,$3,$4) returning id", [
      ctx.institution.id,
      d.campusId,
      d.name,
      d.capacity === "" || d.capacity === undefined ? null : d.capacity,
    ]),
  );
}

// ───────────── Sections ─────────────

export interface SectionRow {
  id: string;
  name: string;
  kind: "homeroom" | "section" | "cohort" | "group";
  campus_id: string;
  campus_name: string;
  period_id: string | null;
  period_name: string | null;
  program_id: string | null;
  program_name: string | null;
  course_id: string | null;
  course_name: string | null;
  course_code: string | null;
  credits: string | null;
  capacity: number | null;
  room_id: string | null;
  room_name: string | null;
  start_date: string | null;
  end_date: string | null;
  archived_at: Date | null;
  enrolled: number;
  teachers: { id: string; person_id: string; name: string; role: string }[];
}

const SECTION_SELECT = `
  select s.id, s.name, s.kind, s.campus_id, c.name as campus_name, s.period_id, ap.name as period_name,
         s.program_id, pr.name as program_name, s.course_id, co.name as course_name, co.code as course_code, co.credits,
         s.capacity, s.room_id, r.name as room_name, s.start_date, s.end_date, s.archived_at,
         (select count(*)::int from enrollments e where e.section_id = s.id and e.start_date <= $1 and (e.end_date is null or e.end_date >= $1)) as enrolled,
         coalesce((select json_agg(json_build_object('id', ta.id, 'person_id', ta.person_id, 'name', p.display_name, 'role', ta.role) order by ta.role, p.display_name)
                     from teaching_assignments ta join people p on p.id = ta.person_id
                    where ta.section_id = s.id and ta.start_date <= $1 and (ta.end_date is null or ta.end_date >= $1)), '[]') as teachers
    from sections s
    join campuses c on c.id = s.campus_id
    left join academic_periods ap on ap.id = s.period_id
    left join programs pr on pr.id = s.program_id
    left join courses co on co.id = s.course_id
    left join rooms r on r.id = s.room_id`;

/** Sections visible to the caller: campus scope of academics.view, or the teacher's own sections. */
export function sectionVisibilityFilter(ctx: WorkspaceCtx): { clause: string; params: unknown[] } {
  if (can(ctx, "academics.view") && !onlyTeacherAcademics(ctx)) {
    const scope = campusScope(ctx, "academics.view");
    return scope === null ? { clause: "true", params: [] } : { clause: "s.campus_id = any($X::uuid[])", params: [scope] };
  }
  return { clause: "s.id = any($X::uuid[])", params: [ctx.teachingSectionIds] };
}

/** True when academics.view comes only from the teacher role (then limited to own sections). */
export function onlyTeacherAcademics(ctx: WorkspaceCtx): boolean {
  return !ctx.grants.some((g) => g.role !== "teacher" && ROLE_PERMISSIONS[g.role].includes("academics.view"));
}

export async function listSections(
  ctx: WorkspaceCtx,
  f: { periodId?: string; campusId?: string; q?: string; includeArchived?: boolean; onDate?: string } = {},
): Promise<SectionRow[]> {
  if (!can(ctx, "academics.view")) throw forbidden();
  const vis = sectionVisibilityFilter(ctx);
  const params: unknown[] = [f.onDate ?? ctx.today];
  const where: string[] = [];
  if (vis.params.length) {
    params.push(vis.params[0]);
    where.push(vis.clause.replace("$X", `$${params.length}`));
  }
  if (!f.includeArchived) where.push("s.archived_at is null");
  if (f.periodId) {
    params.push(f.periodId);
    where.push(`(s.period_id = $${params.length} or s.period_id in (select id from academic_periods where parent_id = $${params.length}))`);
  }
  if (f.campusId) {
    params.push(f.campusId);
    where.push(`s.campus_id = $${params.length}`);
  }
  if (f.q) {
    params.push(`%${f.q.toLowerCase()}%`);
    where.push(`(lower(s.name) like $${params.length} or lower(coalesce(co.name,'')) like $${params.length} or lower(coalesce(co.code,'')) like $${params.length})`);
  }
  return ctxTx(ctx, (tx) => many<SectionRow>(tx, `${SECTION_SELECT} where ${where.join(" and ") || "true"} order by c.name, co.code nulls first, s.name`, params));
}

export async function getSection(ctx: WorkspaceCtx, sectionId: string, onDate?: string): Promise<SectionRow> {
  if (!can(ctx, "academics.view")) throw forbidden();
  const vis = sectionVisibilityFilter(ctx);
  const params: unknown[] = [onDate ?? ctx.today, sectionId];
  let clause = "s.id = $2";
  if (vis.params.length) {
    params.push(vis.params[0]);
    clause += ` and ${vis.clause.replace("$X", `$${params.length}`)}`;
  }
  const s = await ctxTx(ctx, (tx) => one<SectionRow>(tx, `${SECTION_SELECT} where ${clause}`, params));
  if (!s) throw notFound();
  return s;
}

const sectionSchema = z.object({
  name: z.string().trim().min(1, "v.required").max(100),
  kind: z.enum(["homeroom", "section", "cohort", "group"]),
  campusId: uuid,
  periodId: optUuid,
  programId: optUuid,
  courseId: optUuid,
  roomId: optUuid,
  capacity: z.union([z.literal(""), z.coerce.number().int().min(1).max(5000)]).optional(),
  startDate: z.union([z.literal(""), isoDate]).optional(),
  endDate: z.union([z.literal(""), isoDate]).optional(),
});

export async function createSection(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "academics.manage");
  const d = parse(sectionSchema, input);
  assertCampus(ctx, "academics.manage", d.campusId);
  if (d.startDate && d.endDate && d.endDate < d.startDate) throw invalid({ endDate: "v.dateOrder" });
  return ctxTx(ctx, async (tx) => {
    const s = await one<{ id: string }>(
      tx,
      `insert into sections (institution_id, campus_id, period_id, program_id, course_id, room_id, name, kind, capacity, start_date, end_date)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [
        ctx.institution.id,
        d.campusId,
        d.periodId ?? null,
        d.programId ?? null,
        d.courseId ?? null,
        d.roomId ?? null,
        d.name,
        d.kind,
        d.capacity === "" || d.capacity === undefined ? null : d.capacity,
        d.startDate || null,
        d.endDate || null,
      ],
    );
    await audit(tx, ctx.institution.id, "section.created", "section", s!.id, { kind: d.kind });
    return s!;
  });
}

export async function updateSection(ctx: WorkspaceCtx, sectionId: string, input: unknown) {
  assertCan(ctx, "academics.manage");
  const d = parse(sectionSchema.partial(), input);
  await ctxTx(ctx, async (tx) => {
    const cur = await one<{ campus_id: string }>(tx, "select campus_id from sections where id=$1", [sectionId]);
    if (!cur) throw notFound();
    assertCampus(ctx, "academics.manage", cur.campus_id);
    if (d.campusId) assertCampus(ctx, "academics.manage", d.campusId);
    await tx.query(
      `update sections set name=coalesce($2,name), capacity=case when $3::boolean then $4 else capacity end,
         room_id=case when $5::boolean then $6 else room_id end, end_date=case when $7::boolean then $8::date else end_date end
       where id=$1`,
      [
        sectionId,
        d.name ?? null,
        d.capacity !== undefined,
        d.capacity === "" || d.capacity === undefined ? null : d.capacity,
        d.roomId !== undefined,
        d.roomId ?? null,
        d.endDate !== undefined,
        d.endDate || null,
      ],
    );
    await audit(tx, ctx.institution.id, "section.updated", "section", sectionId, { fields: Object.keys(d) });
  });
}

export async function archiveSection(ctx: WorkspaceCtx, sectionId: string) {
  assertCan(ctx, "academics.manage");
  await ctxTx(ctx, async (tx) => {
    const cur = await one<{ campus_id: string }>(tx, "select campus_id from sections where id=$1", [sectionId]);
    if (!cur) throw notFound();
    assertCampus(ctx, "academics.manage", cur.campus_id);
    await tx.query("update sections set archived_at = now() where id=$1", [sectionId]);
    await audit(tx, ctx.institution.id, "section.archived", "section", sectionId, {});
  });
}

// ───────────── Teaching assignments ─────────────

export async function assignTeacher(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "academics.manage");
  const d = parse(z.object({ sectionId: uuid, personId: uuid, role: z.enum(["lead", "assistant"]).default("lead"), startDate: z.union([z.literal(""), isoDate]).optional() }), input);
  return ctxTx(ctx, async (tx) => {
    const s = await one<{ campus_id: string }>(tx, "select campus_id from sections where id=$1 and archived_at is null", [d.sectionId]);
    if (!s) throw notFound();
    assertCampus(ctx, "academics.manage", s.campus_id);
    const emp = await one<{ status: string }>(tx, "select status from employee_profiles where person_id=$1", [d.personId]);
    if (!emp || emp.status !== "active") throw invalid({ personId: "v.invalid" });
    const dup = await one(tx, "select 1 from teaching_assignments where section_id=$1 and person_id=$2 and end_date is null", [d.sectionId, d.personId]);
    if (dup) throw conflict("academics.error.alreadyAssigned");
    // Teacher overlap check against the section's meeting times.
    const clashes = await teacherClashes(tx, d.personId, d.sectionId);
    if (clashes.length) throw new AppError("conflict", "academics.error.teacherOverlap", undefined, { clashes });
    const r = await one<{ id: string }>(
      tx,
      "insert into teaching_assignments (institution_id, section_id, person_id, role, start_date) values ($1,$2,$3,$4,$5) returning id",
      [ctx.institution.id, d.sectionId, d.personId, d.role, d.startDate || ctx.today],
    );
    await audit(tx, ctx.institution.id, "teaching.assigned", "section", d.sectionId, { personId: d.personId, role: d.role });
    return r!;
  });
}

export async function endTeachingAssignment(ctx: WorkspaceCtx, assignmentId: string, endDate?: string) {
  assertCan(ctx, "academics.manage");
  await ctxTx(ctx, async (tx) => {
    const a = await one<{ id: string; section_id: string; start_date: string; campus_id: string }>(
      tx,
      "select ta.id, ta.section_id, ta.start_date, s.campus_id from teaching_assignments ta join sections s on s.id=ta.section_id where ta.id=$1 and ta.end_date is null",
      [assignmentId],
    );
    if (!a) throw notFound();
    assertCampus(ctx, "academics.manage", a.campus_id);
    const end = endDate && isIsoDate(endDate) ? endDate : addDays(ctx.today, -1);
    await tx.query("update teaching_assignments set end_date = greatest(start_date - 1, $2::date), ended_reason='ended' where id=$1", [assignmentId, end]);
    await audit(tx, ctx.institution.id, "teaching.ended", "section", a.section_id, { assignmentId });
  });
}

/** Educators who can be assigned (active employees marked as educators, or any active employee). */
export async function listAssignableEducators(ctx: WorkspaceCtx) {
  assertCan(ctx, "academics.manage");
  return ctxTx(ctx, (tx) =>
    many<{ person_id: string; name: string; job_title: string; is_educator: boolean }>(
      tx,
      `select ep.person_id, p.display_name as name, ep.job_title, ep.is_educator from employee_profiles ep join people p on p.id = ep.person_id
        where ep.status='active' order by ep.is_educator desc, p.display_name`,
    ),
  );
}

// ───────────── Meeting rules and overlaps ─────────────

export interface MeetingRuleRow {
  id: string;
  section_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  room_id: string | null;
  room_name: string | null;
  valid_from: string | null;
  valid_to: string | null;
}

export async function listMeetingRules(ctx: WorkspaceCtx, sectionId: string): Promise<MeetingRuleRow[]> {
  await getSection(ctx, sectionId); // visibility check
  return ctxTx(ctx, (tx) =>
    many<MeetingRuleRow>(
      tx,
      `select m.id, m.section_id, m.weekday, m.start_time, m.end_time, m.room_id, r.name as room_name, m.valid_from, m.valid_to
         from meeting_rules m left join rooms r on r.id = m.room_id
        where m.section_id=$1 and (m.valid_to is null or m.valid_to >= $2) order by m.weekday, m.start_time`,
      [sectionId, ctx.today],
    ),
  );
}

interface Clash {
  kind: "room" | "teacher" | "student";
  sectionName: string;
  weekday: number;
  start: string;
  end: string;
}

async function teacherClashes(tx: Queryable, personId: string, sectionId: string): Promise<Clash[]> {
  return many<Clash>(
    tx,
    `select 'teacher' as kind, s2.name as "sectionName", m2.weekday, m2.start_time as start, m2.end_time as end
       from meeting_rules m1
       join meeting_rules m2 on m2.weekday = m1.weekday and m2.start_time < m1.end_time and m1.start_time < m2.end_time and m2.section_id <> m1.section_id
       join sections s2 on s2.id = m2.section_id and s2.archived_at is null
       join teaching_assignments ta on ta.section_id = m2.section_id and ta.person_id = $1 and ta.end_date is null
      where m1.section_id = $2 and m1.valid_to is null and m2.valid_to is null`,
    [personId, sectionId],
  );
}

const ruleSchema = z
  .object({
    sectionId: uuid,
    weekday: z.coerce.number().int().min(1).max(7),
    startTime: hhmm,
    endTime: hhmm,
    roomId: optUuid,
    force: z.union([z.literal("on"), z.literal("true"), z.boolean()]).optional(),
  })
  .refine((d) => d.endTime > d.startTime, { path: ["endTime"], message: "v.timeOrder" });

/**
 * Add a weekly meeting. Room and teacher overlaps block the save (unless force); overlaps for
 * enrolled students are returned as warnings only.
 */
export async function addMeetingRule(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; warnings: Clash[] }> {
  assertCan(ctx, "academics.manage");
  const d = parse(ruleSchema, input);
  const force = d.force === "on" || d.force === "true" || d.force === true;
  return ctxTx(ctx, async (tx) => {
    const s = await one<{ campus_id: string }>(tx, "select campus_id from sections where id=$1 and archived_at is null", [d.sectionId]);
    if (!s) throw notFound();
    assertCampus(ctx, "academics.manage", s.campus_id);
    const roomId = d.roomId ?? (await one<{ room_id: string | null }>(tx, "select room_id from sections where id=$1", [d.sectionId]))?.room_id ?? null;
    const overlap = `m.weekday = $1 and m.start_time < $3 and $2 < m.end_time and m.valid_to is null and m.section_id <> $4`;
    const roomClash = roomId
      ? await many<Clash>(
          tx,
          `select 'room' as kind, s.name as "sectionName", m.weekday, m.start_time as start, m.end_time as end
             from meeting_rules m join sections s on s.id = m.section_id and s.archived_at is null
            where ${overlap} and coalesce(m.room_id, s.room_id) = $5`,
          [d.weekday, d.startTime, d.endTime, d.sectionId, roomId],
        )
      : [];
    const teacherClash = await many<Clash>(
      tx,
      `select distinct 'teacher' as kind, s.name as "sectionName", m.weekday, m.start_time as start, m.end_time as end
         from meeting_rules m join sections s on s.id = m.section_id and s.archived_at is null
         join teaching_assignments ta on ta.section_id = m.section_id and ta.end_date is null
        where ${overlap} and ta.person_id in (select person_id from teaching_assignments where section_id = $4 and end_date is null)`,
      [d.weekday, d.startTime, d.endTime, d.sectionId],
    );
    const blocking = [...roomClash, ...teacherClash];
    if (blocking.length && !force) throw new AppError("conflict", "academics.error.overlap", undefined, { clashes: blocking });
    const studentClash = await many<Clash>(
      tx,
      `select distinct 'student' as kind, s.name as "sectionName", m.weekday, m.start_time as start, m.end_time as end
         from meeting_rules m join sections s on s.id = m.section_id and s.archived_at is null
         join enrollments e2 on e2.section_id = m.section_id and e2.end_date is null
        where ${overlap} and e2.person_id in (select person_id from enrollments where section_id = $4 and end_date is null)`,
      [d.weekday, d.startTime, d.endTime, d.sectionId],
    );
    const r = await one<{ id: string }>(
      tx,
      "insert into meeting_rules (institution_id, section_id, weekday, start_time, end_time, room_id, valid_from) values ($1,$2,$3,$4,$5,$6,$7) returning id",
      [ctx.institution.id, d.sectionId, d.weekday, d.startTime, d.endTime, d.roomId ?? null, ctx.today],
    );
    await audit(tx, ctx.institution.id, "schedule.rule_added", "section", d.sectionId, { weekday: d.weekday, start: d.startTime, forced: force && blocking.length > 0 });
    return { id: r!.id, warnings: studentClash };
  });
}

/** Stop a weekly meeting from today. Past sessions and their registers stay untouched. */
export async function endMeetingRule(ctx: WorkspaceCtx, ruleId: string) {
  assertCan(ctx, "academics.manage");
  await ctxTx(ctx, async (tx) => {
    const r = await one<{ section_id: string; campus_id: string }>(
      tx,
      "select m.section_id, s.campus_id from meeting_rules m join sections s on s.id=m.section_id where m.id=$1",
      [ruleId],
    );
    if (!r) throw notFound();
    assertCampus(ctx, "academics.manage", r.campus_id);
    await tx.query("update meeting_rules set valid_to = $2 where id=$1", [ruleId, addDays(ctx.today, -1)]);
    // Remove future generated sessions that have no register yet.
    await tx.query(
      `delete from class_sessions cs where cs.meeting_rule_id=$1 and cs.date >= $2
         and not exists (select 1 from attendance_registers ar where ar.session_id = cs.id)`,
      [ruleId, ctx.today],
    );
    await audit(tx, ctx.institution.id, "schedule.rule_ended", "section", r.section_id, { ruleId });
  });
}

// ───────────── Holidays ─────────────

export async function listHolidays(ctx: WorkspaceCtx) {
  return ctxTx(ctx, (tx) => many<{ id: string; date: string; name: string; campus_id: string | null }>(tx, "select id, date, name, campus_id from holidays order by date"));
}

export async function addHoliday(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "academics.manage");
  const d = parse(z.object({ date: isoDate, name: z.string().trim().min(1, "v.required").max(80), campusId: optUuid }), input);
  await ctxTx(ctx, async (tx) => {
    await tx.query("insert into holidays (institution_id, date, name, campus_id) values ($1,$2,$3,$4)", [ctx.institution.id, d.date, d.name, d.campusId ?? null]);
    // Cancel generated sessions on that day that have no submitted register.
    await tx.query(
      `update class_sessions cs set status='cancelled', cancel_reason=$2
        where cs.date=$1 and cs.status='scheduled'
          and ($3::uuid is null or cs.section_id in (select id from sections where campus_id=$3))
          and not exists (select 1 from attendance_registers ar where ar.session_id=cs.id and ar.status='submitted')`,
      [d.date, d.name, d.campusId ?? null],
    );
    await audit(tx, ctx.institution.id, "calendar.holiday_added", "holiday", null, { date: d.date });
  });
}

// ───────────── Sessions ─────────────

/**
 * Materialise dated sessions from weekly rules for [from, to] (max 62 days). Idempotent thanks to
 * the unique (section, date, start_time) key. Holidays and dates outside the section's period are skipped.
 */
export async function ensureSessions(tx: Queryable, institutionId: string, from: string, to: string) {
  if (daysBetween(from, to) > 62) to = addDays(from, 62);
  await tx.query(
    `insert into class_sessions (institution_id, section_id, date, start_time, end_time, room_id, meeting_rule_id)
     select m.institution_id, m.section_id, d::date, m.start_time, m.end_time, coalesce(m.room_id, s.room_id), m.id
       from meeting_rules m
       join sections s on s.id = m.section_id and s.archived_at is null
       left join academic_periods ap on ap.id = s.period_id
       cross join generate_series($2::date, $3::date, interval '1 day') d
      where m.institution_id = $1
        and extract(isodow from d) = m.weekday
        and (m.valid_from is null or d::date >= m.valid_from)
        and (m.valid_to is null or d::date <= m.valid_to)
        and (s.start_date is null or d::date >= s.start_date)
        and (s.end_date is null or d::date <= s.end_date)
        and (ap.id is null or (d::date between ap.start_date and ap.end_date))
        and not exists (select 1 from holidays h where h.date = d::date and (h.campus_id is null or h.campus_id = s.campus_id))
     on conflict (institution_id, section_id, date, start_time) do nothing`,
    [institutionId, from, to],
  );
}

export interface SessionRow {
  id: string;
  section_id: string;
  section_name: string;
  section_kind: string;
  course_code: string | null;
  course_name: string | null;
  campus_id: string;
  campus_name: string;
  date: string;
  start_time: string;
  end_time: string;
  room_name: string | null;
  status: "scheduled" | "cancelled";
  cancel_reason: string | null;
  is_one_off: boolean;
  teachers: string[];
  register_status: "draft" | "submitted" | null;
}

/** Timetable for a date range, limited to what the caller may see. */
export async function listSessions(
  ctx: WorkspaceCtx,
  f: { from: string; to: string; sectionIds?: string[]; mine?: boolean; campusId?: string },
): Promise<SessionRow[]> {
  if (!isIsoDate(f.from) || !isIsoDate(f.to)) throw invalid({ from: "v.date" });
  let sectionIds: string[] | null = f.sectionIds ?? null;
  if (f.mine || !can(ctx, "academics.view") || onlyTeacherAcademics(ctx)) {
    const own = await ownSectionIds(ctx, f.from, f.to);
    sectionIds = sectionIds ? sectionIds.filter((s) => own.includes(s)) : own;
  }
  const scope = can(ctx, "academics.view") && !onlyTeacherAcademics(ctx) ? campusScope(ctx, "academics.view") : null;
  return ctxTx(ctx, async (tx) => {
    await ensureSessions(tx, ctx.institution.id, f.from, f.to);
    return many<SessionRow>(
      tx,
      `select cs.id, cs.section_id, s.name as section_name, s.kind as section_kind, co.code as course_code, co.name as course_name,
              s.campus_id, c.name as campus_name, cs.date, cs.start_time, cs.end_time, r.name as room_name, cs.status, cs.cancel_reason, cs.is_one_off,
              coalesce((select array_agg(p.display_name order by ta.role, p.display_name) from teaching_assignments ta join people p on p.id=ta.person_id
                         where ta.section_id = s.id and ta.start_date <= cs.date and (ta.end_date is null or ta.end_date >= cs.date)), '{}') as teachers,
              ar.status as register_status
         from class_sessions cs
         join sections s on s.id = cs.section_id
         join campuses c on c.id = s.campus_id
         left join courses co on co.id = s.course_id
         left join rooms r on r.id = cs.room_id
         left join attendance_registers ar on ar.session_id = cs.id
        where cs.date between $1 and $2
          and ($3::uuid[] is null or cs.section_id = any($3))
          and ($4::uuid[] is null or s.campus_id = any($4))
          and ($5::uuid is null or s.campus_id = $5)
        order by cs.date, cs.start_time, s.name`,
      [f.from, f.to, sectionIds, scope, f.campusId ?? null],
    );
  });
}

/** Sections the caller attends or teaches (or whose learners they guard) in a date range. */
export async function ownSectionIds(ctx: WorkspaceCtx, from: string, to: string): Promise<string[]> {
  const guardianStudents = ctx.guardianOf.filter((g) => g.canViewSchedule).map((g) => g.studentPersonId);
  return ctxTx(ctx, async (tx) => {
    const rows = await many<{ section_id: string }>(
      tx,
      `select section_id from teaching_assignments where person_id=$1 and start_date <= $3 and (end_date is null or end_date >= $2)
         and exists (select 1 from employee_profiles ep where ep.person_id=$1 and ep.status='active')
       union
       select section_id from enrollments where person_id = any($4::uuid[]) and start_date <= $3 and (end_date is null or end_date >= $2)`,
      [ctx.personId, from, to, [...(ctx.isStudent ? [ctx.personId] : []), ...guardianStudents]],
    );
    return rows.map((r) => r.section_id);
  });
}

export async function cancelSession(ctx: WorkspaceCtx, sessionId: string, reason: string) {
  assertCan(ctx, "academics.manage");
  await ctxTx(ctx, async (tx) => {
    const s = await one<{ campus_id: string; section_id: string; register: string | null }>(
      tx,
      "select sc.campus_id, cs.section_id, ar.status as register from class_sessions cs join sections sc on sc.id=cs.section_id left join attendance_registers ar on ar.session_id=cs.id where cs.id=$1",
      [sessionId],
    );
    if (!s) throw notFound();
    assertCampus(ctx, "academics.manage", s.campus_id);
    if (s.register === "submitted") throw conflict("academics.error.sessionHasRegister");
    await tx.query("update class_sessions set status='cancelled', cancel_reason=$2 where id=$1", [sessionId, reason.trim().slice(0, 200) || null]);
    await audit(tx, ctx.institution.id, "schedule.session_cancelled", "section", s.section_id, { sessionId });
  });
}

export async function restoreSession(ctx: WorkspaceCtx, sessionId: string) {
  assertCan(ctx, "academics.manage");
  await ctxTx(ctx, async (tx) => {
    const s = await one<{ campus_id: string }>(tx, "select sc.campus_id from class_sessions cs join sections sc on sc.id=cs.section_id where cs.id=$1", [sessionId]);
    if (!s) throw notFound();
    assertCampus(ctx, "academics.manage", s.campus_id);
    await tx.query("update class_sessions set status='scheduled', cancel_reason=null where id=$1", [sessionId]);
  });
}

export async function addOneOffSession(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "academics.manage");
  const d = parse(
    z.object({ sectionId: uuid, date: isoDate, startTime: hhmm, endTime: hhmm, roomId: optUuid }).refine((x) => x.endTime > x.startTime, { path: ["endTime"], message: "v.timeOrder" }),
    input,
  );
  return ctxTx(ctx, async (tx) => {
    const s = await one<{ campus_id: string; room_id: string | null }>(tx, "select campus_id, room_id from sections where id=$1 and archived_at is null", [d.sectionId]);
    if (!s) throw notFound();
    assertCampus(ctx, "academics.manage", s.campus_id);
    const r = await one<{ id: string }>(
      tx,
      `insert into class_sessions (institution_id, section_id, date, start_time, end_time, room_id, is_one_off) values ($1,$2,$3,$4,$5,$6,true)
       on conflict (institution_id, section_id, date, start_time) do update set status='scheduled' returning id`,
      [ctx.institution.id, d.sectionId, d.date, d.startTime, d.endTime, d.roomId ?? s.room_id],
    );
    await audit(tx, ctx.institution.id, "schedule.one_off_added", "section", d.sectionId, { date: d.date });
    return r!;
  });
}

export { isoWeekday };
