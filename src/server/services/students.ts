// Student records, dated enrollment and guardian links.
// A student's institution record (student_profiles) is distinct from their enrollments in
// sections and programs. Enrollment history is kept when a learner moves, repeats, graduates or
// withdraws: rows are closed with an end date, never deleted.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertCampus, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { addDays, isIsoDate } from "@/lib/dates";
import { audit } from "./audit";

const uuid = z.string().uuid();
const optUuid = z
  .string()
  .uuid()
  .nullable()
  .optional()
  .or(z.literal("").transform(() => null));
const isoDate = z.string().refine(isIsoDate, "v.date");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null));

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

export const nfc = (s: string) => s.normalize("NFC").trim();

/** A LIKE pattern that matches the term anywhere, with %, _ and \\ in the term taken literally. */
export const likeTerm = (s: string) => `%${nfc(s).toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;

// ───────────── Access ─────────────

export type StudentAccess = "full" | "limited" | "guardian" | "self";

/**
 * How much of a student record the caller may see.
 * full: students.view within campus scope · limited: teacher of a section the learner is in ·
 * guardian: verified link · self: the learner. null = no access (callers return 404).
 */
export async function studentAccess(ctx: WorkspaceCtx, personId: string, tx?: Queryable): Promise<StudentAccess | null> {
  const run = async (q: Queryable) => {
    const sp = await one<{ campus_id: string }>(q, "select campus_id from student_profiles where person_id=$1", [personId]);
    if (!sp) return null;
    if (can(ctx, "students.view") && inCampusScope(ctx, "students.view", sp.campus_id)) return "full" as const;
    if (ctx.isStudent && personId === ctx.personId) return "self" as const;
    if (ctx.guardianOf.some((g) => g.studentPersonId === personId)) return "guardian" as const;
    if (ctx.teachingSectionIds.length) {
      const taught = await one(
        q,
        "select 1 from enrollments where person_id=$1 and section_id = any($2::uuid[]) and start_date <= $3 and (end_date is null or end_date >= $3)",
        [personId, ctx.teachingSectionIds, ctx.today],
      );
      if (taught) return "limited" as const;
    }
    return null;
  };
  return tx ? run(tx) : ctxTx(ctx, run);
}

// ───────────── Directory ─────────────

export interface StudentListRow {
  person_id: string;
  student_number: string;
  display_name: string;
  local_name: string | null;
  latin_name: string | null;
  status: string;
  campus_id: string;
  campus_name: string;
  enrollment_date: string;
  has_account: boolean;
  sections: string[];
}

export interface StudentFilters {
  q?: string;
  campusId?: string;
  programId?: string;
  sectionId?: string;
  periodId?: string;
  status?: string;
  sort?: "name" | "number" | "enrolled" | "-name" | "-number" | "-enrolled";
  page?: number;
  pageSize?: number;
}

export async function listStudents(ctx: WorkspaceCtx, f: StudentFilters = {}): Promise<{ rows: StudentListRow[]; total: number; page: number; pageSize: number }> {
  assertCan(ctx, "students.view");
  const scope = campusScope(ctx, "students.view");
  const pageSize = Math.min(Math.max(f.pageSize ?? 25, 5), 200);
  const page = Math.max(f.page ?? 1, 1);
  const params: unknown[] = [ctx.today];
  const where: string[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replaceAll("$?", `$${params.length}`));
  };
  if (scope) add("sp.campus_id = any($?::uuid[])", scope);
  if (f.campusId) add("sp.campus_id = $?", f.campusId);
  if (f.status) add("sp.status = $?", f.status);
  else where.push("sp.status <> 'archived'");
  if (f.q) {
    const q = likeTerm(f.q);
    add("(lower(p.display_name) like $? or lower(coalesce(p.local_name,'')) like $? or lower(coalesce(p.latin_name,'')) like $? or lower(sp.student_number) like $?)", q);
  }
  if (f.sectionId) add("exists (select 1 from enrollments e where e.person_id=sp.person_id and e.section_id=$? and e.start_date <= $1 and (e.end_date is null or e.end_date >= $1))", f.sectionId);
  if (f.programId)
    add(
      "(exists (select 1 from program_enrollments pe where pe.person_id=sp.person_id and pe.program_id=$? and pe.end_date is null) or exists (select 1 from enrollments e join sections s on s.id=e.section_id where e.person_id=sp.person_id and s.program_id=$? and e.end_date is null))",
      f.programId,
    );
  if (f.periodId)
    add(
      "exists (select 1 from enrollments e join sections s on s.id=e.section_id where e.person_id=sp.person_id and (s.period_id=$? or s.period_id in (select id from academic_periods where parent_id=$?)))",
      f.periodId,
    );
  const order =
    {
      name: "p.display_name asc",
      "-name": "p.display_name desc",
      number: "sp.student_number asc",
      "-number": "sp.student_number desc",
      enrolled: "sp.enrollment_date asc",
      "-enrolled": "sp.enrollment_date desc",
    }[f.sort ?? "name"] ?? "p.display_name asc";
  const w = where.length ? `where ${where.join(" and ")}` : "";
  return ctxTx(ctx, async (tx) => {
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n from student_profiles sp join people p on p.id=sp.person_id where $1::date is not null ${where.length ? "and " + where.join(" and ") : ""}`, params))!.n;
    const rows = await many<StudentListRow>(
      tx,
      `select sp.person_id, sp.student_number, p.display_name, p.local_name, p.latin_name, sp.status, sp.campus_id, c.name as campus_name,
              sp.enrollment_date, (p.user_id is not null) as has_account,
              coalesce((select array_agg(s.name order by s.name) from enrollments e join sections s on s.id=e.section_id
                         where e.person_id=sp.person_id and e.start_date <= $1 and (e.end_date is null or e.end_date >= $1)), '{}') as sections
         from student_profiles sp join people p on p.id=sp.person_id join campuses c on c.id=sp.campus_id
         ${w} order by ${order}, p.display_name limit ${pageSize} offset ${(page - 1) * pageSize}`,
      params,
    );
    return { rows, total, page, pageSize };
  });
}

// ───────────── Profile ─────────────

export interface StudentProfile {
  access: StudentAccess;
  person_id: string;
  student_number: string;
  display_name: string;
  local_name: string | null;
  latin_name: string | null;
  email: string | null;
  phone: string | null;
  birth_date: string | null;
  status: string;
  campus_id: string;
  campus_name: string;
  enrollment_date: string;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  has_account: boolean;
}

export async function getStudent(ctx: WorkspaceCtx, personId: string): Promise<StudentProfile> {
  return ctxTx(ctx, async (tx) => {
    const access = await studentAccess(ctx, personId, tx);
    if (!access) throw notFound();
    const r = await one<Omit<StudentProfile, "access">>(
      tx,
      `select sp.person_id, sp.student_number, p.display_name, p.local_name, p.latin_name, p.email, p.phone, p.birth_date, sp.status,
              sp.campus_id, c.name as campus_name, sp.enrollment_date, sp.emergency_contact_name, sp.emergency_contact_phone, (p.user_id is not null) as has_account
         from student_profiles sp join people p on p.id=sp.person_id join campuses c on c.id=sp.campus_id where sp.person_id=$1`,
      [personId],
    );
    if (!r) throw notFound();
    // Return only the fields this role may see.
    const sensitive = access === "full" ? can(ctx, "students.sensitive") : access === "self";
    if (!sensitive) {
      r.birth_date = null;
      r.emergency_contact_name = null;
      r.emergency_contact_phone = null;
    }
    if (access === "limited") {
      r.email = null;
      r.phone = null;
    }
    return { ...r, access };
  });
}

const studentSchema = z.object({
  studentNumber: z.string().trim().min(1, "v.required").max(40),
  displayName: z.string().trim().min(1, "v.required").max(160),
  localName: optText(160),
  latinName: optText(160),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .optional()
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "v.email")
    .transform((v) => v || null),
  phone: optText(40),
  birthDate: z
    .union([z.literal(""), isoDate])
    .optional()
    .transform((v) => v || null),
  campusId: uuid,
  enrollmentDate: z
    .union([z.literal(""), isoDate])
    .optional()
    .transform((v) => v || null),
  emergencyContactName: optText(160),
  emergencyContactPhone: optText(40),
});
export type StudentInput = z.input<typeof studentSchema>;

export async function insertStudent(tx: Queryable, ctx: WorkspaceCtx, d: z.output<typeof studentSchema>, source: string) {
  const p = await one<{ id: string }>(
    tx,
    "insert into people (institution_id, display_name, local_name, latin_name, email, phone, birth_date) values ($1,$2,$3,$4,$5,$6,$7) returning id",
    [ctx.institution.id, nfc(d.displayName), d.localName, d.latinName, d.email, d.phone, d.birthDate],
  );
  await tx.query(
    `insert into student_profiles (institution_id, person_id, student_number, campus_id, enrollment_date, emergency_contact_name, emergency_contact_phone)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [ctx.institution.id, p!.id, nfc(d.studentNumber), d.campusId, d.enrollmentDate ?? ctx.today, d.emergencyContactName, d.emergencyContactPhone],
  );
  await audit(tx, ctx.institution.id, "student.created", "person", p!.id, { source });
  return p!.id;
}

export async function createStudent(ctx: WorkspaceCtx, input: unknown): Promise<{ personId: string }> {
  assertCan(ctx, "students.create");
  const d = parse(studentSchema, input);
  assertCampus(ctx, "students.create", d.campusId);
  try {
    return await ctxTx(ctx, async (tx) => ({ personId: await insertStudent(tx, ctx, d, "manual") }));
  } catch (e) {
    if (isUniqueViolation(e, "student_profiles_institution_id_student_number_key")) throw invalid({ studentNumber: "people.error.studentIdTaken" });
    throw e;
  }
}

const TRACKED = ["display_name", "local_name", "latin_name", "email", "phone", "birth_date", "campus_id", "student_number", "emergency_contact_name", "emergency_contact_phone", "enrollment_date"] as const;

export async function updateStudent(ctx: WorkspaceCtx, personId: string, input: unknown) {
  assertCan(ctx, "students.edit");
  const d = parse(studentSchema, input);
  try {
    await ctxTx(ctx, async (tx) => {
      const cur = await one<Record<string, unknown>>(
        tx,
        `select p.display_name, p.local_name, p.latin_name, p.email, p.phone, p.birth_date, sp.campus_id, sp.student_number,
                sp.emergency_contact_name, sp.emergency_contact_phone, sp.enrollment_date
           from student_profiles sp join people p on p.id=sp.person_id where sp.person_id=$1 for update of sp`,
        [personId],
      );
      if (!cur) throw notFound();
      assertCampus(ctx, "students.edit", cur.campus_id as string);
      assertCampus(ctx, "students.edit", d.campusId);
      const canSensitive = can(ctx, "students.sensitive");
      const next: Record<string, unknown> = {
        display_name: nfc(d.displayName),
        local_name: d.localName,
        latin_name: d.latinName,
        email: d.email,
        phone: d.phone,
        birth_date: canSensitive ? d.birthDate : cur.birth_date,
        campus_id: d.campusId,
        student_number: nfc(d.studentNumber),
        emergency_contact_name: canSensitive ? d.emergencyContactName : cur.emergency_contact_name,
        emergency_contact_phone: canSensitive ? d.emergencyContactPhone : cur.emergency_contact_phone,
        enrollment_date: d.enrollmentDate ?? cur.enrollment_date,
      };
      const changes = TRACKED.filter((k) => (cur[k] ?? null) !== (next[k] ?? null)).map((k) => ({
        field: k,
        // Sensitive values are not copied into the history.
        from: k.startsWith("emergency") || k === "birth_date" ? undefined : cur[k],
        to: k.startsWith("emergency") || k === "birth_date" ? undefined : next[k],
      }));
      if (!changes.length) return;
      await tx.query(
        "update people set display_name=$2, local_name=$3, latin_name=$4, email=$5, phone=$6, birth_date=$7, updated_at=now() where id=$1",
        [personId, next.display_name, next.local_name, next.latin_name, next.email, next.phone, next.birth_date],
      );
      await tx.query(
        "update student_profiles set campus_id=$2, student_number=$3, emergency_contact_name=$4, emergency_contact_phone=$5, enrollment_date=$6 where person_id=$1",
        [personId, next.campus_id, next.student_number, next.emergency_contact_name, next.emergency_contact_phone, next.enrollment_date],
      );
      await audit(tx, ctx.institution.id, "student.updated", "person", personId, { changes });
    });
  } catch (e) {
    if (isUniqueViolation(e, "student_profiles_institution_id_student_number_key")) throw invalid({ studentNumber: "people.error.studentIdTaken" });
    throw e;
  }
}

/**
 * Change a student's status. Withdrawing or graduating closes open enrollments at the effective
 * date (so the learner leaves current rosters) while past registers keep their marks.
 */
export async function setStudentStatus(ctx: WorkspaceCtx, personId: string, input: unknown) {
  const d = parse(
    z.object({
      status: z.enum(["active", "withdrawn", "graduated", "archived"]),
      effectiveDate: z
        .union([z.literal(""), isoDate])
        .optional()
        .transform((v) => v || null),
      reason: optText(300),
    }),
    input,
  );
  assertCan(ctx, "students.archive");
  await ctxTx(ctx, async (tx) => {
    const cur = await one<{ status: string; campus_id: string }>(tx, "select status, campus_id from student_profiles where person_id=$1 for update", [personId]);
    if (!cur) throw notFound();
    assertCampus(ctx, "students.archive", cur.campus_id);
    if (cur.status === d.status) return;
    const eff = d.effectiveDate ?? ctx.today;
    if (d.status === "withdrawn" || d.status === "graduated") {
      await tx.query(
        `update enrollments set end_date = greatest(start_date - 1, $2::date - 1), status=$3, end_reason=$4 where person_id=$1 and end_date is null`,
        [personId, eff, d.status === "graduated" ? "graduated" : "withdrawn", d.reason],
      );
      await tx.query("update program_enrollments set end_date=$2, status=$3 where person_id=$1 and end_date is null", [personId, eff, d.status === "graduated" ? "completed" : "withdrawn"]);
      // End the learner's own portal access; guardian links stay for history but grant nothing for inactive learners.
      await tx.query(
        `update role_grants set revoked_at=now(), revoked_by=$2 where role='student' and revoked_at is null
           and membership_id in (select id from memberships where person_id=$1)`,
        [personId, ctx.user.id],
      );
    }
    await tx.query("update student_profiles set status=$2, status_changed_at=now() where person_id=$1", [personId, d.status]);
    await audit(tx, ctx.institution.id, `student.status_${d.status}`, "person", personId, { from: cur.status, effectiveDate: eff, reason: d.reason });
  });
}

// ───────────── Enrollment ─────────────

export interface EnrollmentRow {
  id: string;
  section_id: string;
  section_name: string;
  section_kind: string;
  course_name: string | null;
  period_name: string | null;
  start_date: string;
  end_date: string | null;
  status: string;
  end_reason: string | null;
  created_by_name: string | null;
  created_at: Date;
}

export async function listEnrollments(ctx: WorkspaceCtx, personId: string): Promise<EnrollmentRow[]> {
  return ctxTx(ctx, async (tx) => {
    const access = await studentAccess(ctx, personId, tx);
    if (!access) throw notFound();
    return many<EnrollmentRow>(
      tx,
      `select e.id, e.section_id, s.name as section_name, s.kind as section_kind, co.name as course_name, ap.name as period_name,
              e.start_date, e.end_date, e.status, e.end_reason, u.display_name as created_by_name, e.created_at
         from enrollments e join sections s on s.id=e.section_id left join courses co on co.id=s.course_id
         left join academic_periods ap on ap.id=s.period_id left join users u on u.id=e.created_by
        where e.person_id=$1 ${access === "limited" ? "and e.section_id = any($2::uuid[])" : ""}
        order by (e.end_date is null) desc, e.start_date desc`,
      access === "limited" ? [personId, ctx.teachingSectionIds] : [personId],
    );
  });
}

/** Free places in a class from a date on, or null when it has no limit. Locks the class until the transaction ends. */
export async function placesLeft(tx: Queryable, sectionId: string, onDate: string): Promise<{ capacity: number | null; left: number | null }> {
  const s = await one<{ capacity: number | null; n: number }>(
    tx,
    `select s.capacity, (select count(*)::int from enrollments e where e.section_id=s.id and (e.end_date is null or e.end_date >= $2)) as n
       from sections s where s.id=$1 for update`,
    [sectionId, onDate],
  );
  if (!s) throw notFound();
  return { capacity: s.capacity, left: s.capacity === null ? null : s.capacity - s.n };
}

async function checkCapacity(tx: Queryable, sectionId: string, onDate: string) {
  const { capacity, left } = await placesLeft(tx, sectionId, onDate);
  if (left !== null && left <= 0) throw conflict("people.error.sectionFull", { capacity: capacity! });
}

const enrollSchema = z.object({ personId: uuid, sectionId: uuid, startDate: isoDate });

/** Enroll a learner in a section from a date. Enforces capacity and rejects duplicate active registrations. */
export async function enroll(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; warnings: string[] }> {
  assertCan(ctx, "students.enroll");
  const d = parse(enrollSchema, input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const sp = await one<{ status: string; campus_id: string }>(tx, "select status, campus_id from student_profiles where person_id=$1", [d.personId]);
      if (!sp) throw notFound();
      assertCampus(ctx, "students.enroll", sp.campus_id);
      if (sp.status !== "active") throw conflict("people.error.studentInactive");
      const sec = await one<{ campus_id: string; archived_at: Date | null; end_date: string | null }>(tx, "select campus_id, archived_at, end_date from sections where id=$1", [d.sectionId]);
      if (!sec || sec.archived_at) throw notFound();
      assertCampus(ctx, "students.enroll", sec.campus_id);
      const dup = await one(tx, "select 1 from enrollments where person_id=$1 and section_id=$2 and (end_date is null or end_date >= $3)", [d.personId, d.sectionId, d.startDate]);
      if (dup) throw conflict("people.error.alreadyEnrolled");
      await checkCapacity(tx, d.sectionId, d.startDate);
      const r = await one<{ id: string }>(
        tx,
        "insert into enrollments (institution_id, person_id, section_id, start_date, created_by) values ($1,$2,$3,$4,$5) returning id",
        [ctx.institution.id, d.personId, d.sectionId, d.startDate, ctx.user.id],
      );
      // Warn (do not block) about timetable clashes with the learner's other sections.
      const clashes = await many<{ name: string }>(
        tx,
        `select distinct s2.name from meeting_rules m1 join meeting_rules m2 on m2.weekday=m1.weekday and m2.start_time < m1.end_time and m1.start_time < m2.end_time
           join enrollments e2 on e2.section_id = m2.section_id and e2.person_id=$2 and e2.end_date is null and e2.section_id <> $1
           join sections s2 on s2.id = m2.section_id
          where m1.section_id=$1 and m1.valid_to is null and m2.valid_to is null`,
        [d.sectionId, d.personId],
      );
      await audit(tx, ctx.institution.id, "enrollment.created", "person", d.personId, { sectionId: d.sectionId, startDate: d.startDate });
      return { id: r!.id, warnings: clashes.map((c) => c.name) };
    });
  } catch (e) {
    if (isUniqueViolation(e, "enrollments_open_uq")) throw conflict("people.error.alreadyEnrolled");
    throw e;
  }
}

/**
 * Transfer between sections with an effective date: the first enrollment closes the day before,
 * the new one starts on the effective date. Earlier attendance stays on the original register.
 */
export async function transferEnrollment(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "students.enroll");
  const d = parse(z.object({ enrollmentId: uuid, toSectionId: uuid, effectiveDate: isoDate, reason: optText(300) }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const e = await one<{ id: string; person_id: string; section_id: string; start_date: string; end_date: string | null; campus_id: string }>(
        tx,
        "select e.id, e.person_id, e.section_id, e.start_date, e.end_date, sp.campus_id from enrollments e join student_profiles sp on sp.person_id=e.person_id where e.id=$1 for update of e",
        [d.enrollmentId],
      );
      if (!e) throw notFound();
      assertCampus(ctx, "students.enroll", e.campus_id);
      if (e.end_date !== null) throw conflict("people.error.enrollmentClosed");
      if (e.section_id === d.toSectionId) throw invalid({ toSectionId: "v.invalid" });
      if (d.effectiveDate <= e.start_date) throw invalid({ effectiveDate: "people.error.transferBeforeStart" });
      const to = await one<{ campus_id: string; archived_at: Date | null }>(tx, "select campus_id, archived_at from sections where id=$1", [d.toSectionId]);
      if (!to || to.archived_at) throw notFound();
      assertCampus(ctx, "students.enroll", to.campus_id);
      const dup = await one(tx, "select 1 from enrollments where person_id=$1 and section_id=$2 and (end_date is null or end_date >= $3)", [e.person_id, d.toSectionId, d.effectiveDate]);
      if (dup) throw conflict("people.error.alreadyEnrolled");
      await checkCapacity(tx, d.toSectionId, d.effectiveDate);
      const n = await one<{ id: string }>(
        tx,
        "insert into enrollments (institution_id, person_id, section_id, start_date, created_by) values ($1,$2,$3,$4,$5) returning id",
        [ctx.institution.id, e.person_id, d.toSectionId, d.effectiveDate, ctx.user.id],
      );
      await tx.query("update enrollments set end_date=$2, status='transferred', end_reason=$3, transferred_to=$4 where id=$1", [
        e.id,
        addDays(d.effectiveDate, -1),
        d.reason ?? "transfer",
        n!.id,
      ]);
      await audit(tx, ctx.institution.id, "enrollment.transferred", "person", e.person_id, { from: e.section_id, to: d.toSectionId, effectiveDate: d.effectiveDate });
      return n!;
    });
  } catch (e) {
    if (isUniqueViolation(e, "enrollments_open_uq")) throw conflict("people.error.alreadyEnrolled");
    throw e;
  }
}

/** End one enrollment (drop a section). The last day attended is endDate. */
export async function endEnrollment(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "students.enroll");
  const d = parse(z.object({ enrollmentId: uuid, endDate: isoDate, reason: optText(300) }), input);
  await ctxTx(ctx, async (tx) => {
    const e = await one<{ person_id: string; start_date: string; end_date: string | null; campus_id: string }>(
      tx,
      "select e.person_id, e.start_date, e.end_date, sp.campus_id from enrollments e join student_profiles sp on sp.person_id=e.person_id where e.id=$1 for update of e",
      [d.enrollmentId],
    );
    if (!e) throw notFound();
    assertCampus(ctx, "students.enroll", e.campus_id);
    if (e.end_date !== null) throw conflict("people.error.enrollmentClosed");
    if (d.endDate < addDays(e.start_date, -1)) throw invalid({ endDate: "v.dateOrder" });
    await tx.query("update enrollments set end_date=$2, status='withdrawn', end_reason=$3 where id=$1", [d.enrollmentId, d.endDate, d.reason ?? "dropped"]);
    await audit(tx, ctx.institution.id, "enrollment.ended", "person", e.person_id, { enrollmentId: d.enrollmentId, endDate: d.endDate });
  });
}

export async function enrollInProgram(ctx: WorkspaceCtx, input: unknown) {
  assertCan(ctx, "students.enroll");
  const d = parse(z.object({ personId: uuid, programId: uuid, startDate: isoDate }), input);
  return ctxTx(ctx, async (tx) => {
    const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [d.personId]);
    if (!sp) throw notFound();
    assertCampus(ctx, "students.enroll", sp.campus_id);
    const dup = await one(tx, "select 1 from program_enrollments where person_id=$1 and program_id=$2 and end_date is null", [d.personId, d.programId]);
    if (dup) throw conflict("people.error.alreadyEnrolled");
    const r = await one<{ id: string }>(tx, "insert into program_enrollments (institution_id, person_id, program_id, start_date) values ($1,$2,$3,$4) returning id", [
      ctx.institution.id,
      d.personId,
      d.programId,
      d.startDate,
    ]);
    await audit(tx, ctx.institution.id, "program.enrolled", "person", d.personId, { programId: d.programId });
    return r!;
  });
}

export async function listProgramEnrollments(ctx: WorkspaceCtx, personId: string) {
  return ctxTx(ctx, async (tx) => {
    const access = await studentAccess(ctx, personId, tx);
    if (!access || access === "limited") return [];
    return many<{ id: string; program_name: string; start_date: string; end_date: string | null; status: string }>(
      tx,
      "select pe.id, p.name as program_name, pe.start_date, pe.end_date, pe.status from program_enrollments pe join programs p on p.id=pe.program_id where pe.person_id=$1 order by pe.start_date desc",
      [personId],
    );
  });
}

/**
 * Eligible roster of a section on a date: learners whose dated enrollment covers that date.
 * This is what attendance registers use.
 */
export async function rosterOn(tx: Queryable, sectionId: string, date: string) {
  return many<{ person_id: string; display_name: string; local_name: string | null; student_number: string }>(
    tx,
    `select e.person_id, p.display_name, p.local_name, sp.student_number
       from enrollments e join people p on p.id=e.person_id join student_profiles sp on sp.person_id=e.person_id
      where e.section_id=$1 and e.start_date <= $2 and (e.end_date is null or e.end_date >= $2)
      order by p.display_name`,
    [sectionId, date],
  );
}

export async function sectionRoster(ctx: WorkspaceCtx, sectionId: string, date?: string) {
  const on = date ?? ctx.today;
  return ctxTx(ctx, async (tx) => {
    const s = await one<{ campus_id: string }>(tx, "select campus_id from sections where id=$1", [sectionId]);
    if (!s) throw notFound();
    const allowed = (can(ctx, "students.view") && inCampusScope(ctx, "students.view", s.campus_id)) || ctx.teachingSectionIds.includes(sectionId) || (can(ctx, "academics.view") && inCampusScope(ctx, "academics.view", s.campus_id) && !ctx.roles.has("teacher"));
    if (!allowed) throw forbidden();
    return rosterOn(tx, sectionId, on);
  });
}

// ───────────── Guardians ─────────────

export interface GuardianLinkRow {
  id: string;
  guardian_person_id: string;
  guardian_name: string;
  guardian_email: string | null;
  guardian_phone: string | null;
  guardian_has_account: boolean;
  relationship: string;
  can_view_attendance: boolean;
  can_view_schedule: boolean;
  can_view_announcements: boolean;
  can_view_results: boolean;
  can_view_fees: boolean;
  student_authorized_at: Date | null;
  verified_at: Date | null;
  verified_by_name: string | null;
  expires_at: Date | null;
  revoked_at: Date | null;
}

export async function listGuardianLinks(ctx: WorkspaceCtx, studentPersonId: string): Promise<GuardianLinkRow[]> {
  return ctxTx(ctx, async (tx) => {
    const access = await studentAccess(ctx, studentPersonId, tx);
    if (access !== "full" && access !== "self") throw notFound();
    const showContacts = access === "self" || can(ctx, "students.sensitive");
    const rows = await many<GuardianLinkRow>(
      tx,
      `select gl.id, gl.guardian_person_id, p.display_name as guardian_name, p.email as guardian_email, p.phone as guardian_phone,
              (p.user_id is not null) as guardian_has_account, gl.relationship, gl.can_view_attendance, gl.can_view_schedule, gl.can_view_announcements,
              gl.can_view_results, gl.can_view_fees, gl.student_authorized_at, gl.verified_at, u.display_name as verified_by_name, gl.expires_at, gl.revoked_at
         from guardian_links gl join people p on p.id = gl.guardian_person_id left join users u on u.id = gl.verified_by
        where gl.student_person_id=$1 order by gl.revoked_at nulls first, p.display_name`,
      [studentPersonId],
    );
    if (!showContacts) for (const r of rows) (r.guardian_email = null), (r.guardian_phone = null);
    return rows;
  });
}

const guardianSchema = z.object({
  studentPersonId: uuid,
  guardianPersonId: optUuid,
  name: optText(160),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .optional()
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "v.email")
    .transform((v) => v || null),
  phone: optText(40),
  relationship: z.string().trim().min(1).max(40).default("guardian"),
  canViewAttendance: z.coerce.boolean().default(true),
  canViewSchedule: z.coerce.boolean().default(true),
  canViewAnnouncements: z.coerce.boolean().default(true),
  canViewResults: z.coerce.boolean().default(true),
  canViewFees: z.coerce.boolean().default(true),
  studentAuthorized: z.coerce.boolean().default(false),
  expiresAt: z
    .union([z.literal(""), isoDate])
    .optional()
    .transform((v) => v || null),
});

/**
 * Record a guardian relationship verified by the acting staff member. The guardian sees only what
 * the link allows. For adult learners, access also needs the learner's explicit authorisation.
 */
export async function addGuardianLink(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; guardianPersonId: string }> {
  assertCan(ctx, "guardians.manage");
  const d = parse(guardianSchema, input);
  return ctxTx(ctx, async (tx) => {
    const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [d.studentPersonId]);
    if (!sp) throw notFound();
    assertCampus(ctx, "guardians.manage", sp.campus_id);
    let gid = d.guardianPersonId ?? null;
    if (gid) {
      if (!(await one(tx, "select 1 from people where id=$1", [gid]))) throw invalid({ guardianPersonId: "v.invalid" });
    } else {
      if (!d.name) throw invalid({ name: "v.required" });
      gid = (await one<{ id: string }>(tx, "insert into people (institution_id, display_name, email, phone) values ($1,$2,$3,$4) returning id", [ctx.institution.id, d.name, d.email, d.phone]))!.id;
    }
    if (gid === d.studentPersonId) throw invalid({ guardianPersonId: "v.notYourself" });
    const dup = await one(tx, "select 1 from guardian_links where guardian_person_id=$1 and student_person_id=$2 and revoked_at is null", [gid, d.studentPersonId]);
    if (dup) throw conflict("people.error.guardianExists");
    const r = await one<{ id: string }>(
      tx,
      `insert into guardian_links (institution_id, guardian_person_id, student_person_id, relationship, can_view_attendance, can_view_schedule,
          can_view_announcements, student_authorized_at, verified_by, verified_at, expires_at, can_view_fees, can_view_results)
       values ($1,$2,$3,$4,$5,$6,$7, case when $8 then now() else null end, $9, now(), $10, $11, $12) returning id`,
      [ctx.institution.id, gid, d.studentPersonId, d.relationship, d.canViewAttendance, d.canViewSchedule, d.canViewAnnouncements, d.studentAuthorized, ctx.user.id, d.expiresAt, d.canViewFees, d.canViewResults],
    );
    // A guardian who already has an account here gets the guardian role (access still depends on the link).
    const mem = await one<{ id: string }>(tx, "select m.id from memberships m where m.person_id=$1 and m.status='active'", [gid]);
    if (mem) {
      await tx.query(
        `insert into role_grants (institution_id, membership_id, role, source, granted_by) select $1,$2,'guardian','guardian',$3
          where not exists (select 1 from role_grants where membership_id=$2 and role='guardian' and revoked_at is null)`,
        [ctx.institution.id, mem.id, ctx.user.id],
      );
    }
    await audit(tx, ctx.institution.id, "guardian.linked", "person", d.studentPersonId, { linkId: r!.id, guardianPersonId: gid });
    return { id: r!.id, guardianPersonId: gid };
  });
}

/** Change whether an existing link shows results or fees. Takes effect on the guardian's next request. */
export async function setGuardianVisibility(ctx: WorkspaceCtx, linkId: string, field: unknown, allowed: boolean) {
  assertCan(ctx, "guardians.manage");
  const f = parse(z.object({ field: z.enum(["results", "fees"]) }), { field }).field;
  const column = f === "results" ? "can_view_results" : "can_view_fees";
  await ctxTx(ctx, async (tx) => {
    const l = await one<{ student_person_id: string; campus_id: string }>(
      tx,
      "select gl.student_person_id, sp.campus_id from guardian_links gl join student_profiles sp on sp.person_id = gl.student_person_id where gl.id=$1 and gl.revoked_at is null",
      [linkId],
    );
    if (!l) throw notFound();
    assertCampus(ctx, "guardians.manage", l.campus_id);
    await tx.query(`update guardian_links set ${column}=$2 where id=$1`, [linkId, allowed]);
    await audit(tx, ctx.institution.id, "guardian.visibility_changed", "person", l.student_person_id, { linkId, field: f, allowed });
  });
}

/** Revoke a guardian link. The next request by that guardian for this learner is denied. */
export async function revokeGuardianLink(ctx: WorkspaceCtx, linkId: string) {
  assertCan(ctx, "guardians.manage");
  await ctxTx(ctx, async (tx) => {
    const l = await one<{ student_person_id: string; campus_id: string }>(
      tx,
      "select gl.student_person_id, sp.campus_id from guardian_links gl join student_profiles sp on sp.person_id = gl.student_person_id where gl.id=$1 and gl.revoked_at is null",
      [linkId],
    );
    if (!l) throw notFound();
    assertCampus(ctx, "guardians.manage", l.campus_id);
    await tx.query("update guardian_links set revoked_at=now(), revoked_by=$2 where id=$1", [linkId, ctx.user.id]);
    await audit(tx, ctx.institution.id, "guardian.revoked", "person", l.student_person_id, { linkId });
  });
}

/** Adult learners authorise (or withdraw) guardian access themselves, or staff record it. */
export async function setStudentAuthorization(ctx: WorkspaceCtx, linkId: string, authorized: boolean) {
  await ctxTx(ctx, async (tx) => {
    const l = await one<{ student_person_id: string; campus_id: string }>(
      tx,
      "select gl.student_person_id, sp.campus_id from guardian_links gl join student_profiles sp on sp.person_id=gl.student_person_id where gl.id=$1 and gl.revoked_at is null",
      [linkId],
    );
    if (!l) throw notFound();
    const isSelf = ctx.isStudent && ctx.personId === l.student_person_id;
    if (!isSelf && !(can(ctx, "guardians.manage") && inCampusScope(ctx, "guardians.manage", l.campus_id))) throw forbidden();
    await tx.query("update guardian_links set student_authorized_at = case when $2 then now() else null end where id=$1", [linkId, authorized]);
    await audit(tx, ctx.institution.id, authorized ? "guardian.authorized_by_student" : "guardian.authorization_withdrawn", "person", l.student_person_id, { linkId });
  });
}

/** Learners the signed-in guardian may see (learner switcher). */
export async function myLearners(ctx: WorkspaceCtx) {
  const ids = ctx.guardianOf.map((g) => g.studentPersonId);
  if (!ids.length) return [];
  return ctxTx(ctx, (tx) =>
    many<{ person_id: string; display_name: string; student_number: string; status: string }>(
      tx,
      "select p.id as person_id, p.display_name, sp.student_number, sp.status from people p join student_profiles sp on sp.person_id=p.id where p.id = any($1::uuid[]) order by p.display_name",
      [ids],
    ),
  );
}

export async function personHistory(ctx: WorkspaceCtx, personId: string) {
  return ctxTx(ctx, async (tx) => {
    const access = await studentAccess(ctx, personId, tx);
    const isEmp = !!(await one(tx, "select 1 from employee_profiles where person_id=$1", [personId]));
    if (!(access === "full" || (isEmp && can(ctx, "employees.view")))) throw notFound();
    return many<{ id: string; action: string; details: Record<string, unknown>; actor_name: string | null; created_at: Date }>(
      tx,
      `select a.id, a.action, a.details, u.display_name as actor_name, a.created_at from audit_events a left join users u on u.id=a.actor_user_id
        where a.target_id=$1 order by a.created_at desc limit 100`,
      [personId],
    );
  });
}

// ───────────── Search helpers ─────────────

export interface StudentSearchRow {
  person_id: string;
  student_number: string;
  display_name: string;
  local_name: string | null;
  status: string;
}

/**
 * Scoped student search: staff with students.view search their campuses; teachers search only
 * learners currently enrolled in the sections they teach. Everyone else gets nothing.
 */
export async function searchStudents(ctx: WorkspaceCtx, q: string, limit = 10): Promise<{ rows: StudentSearchRow[]; total: number }> {
  const term = nfc(q ?? "");
  if (!term) return { rows: [], total: 0 };
  if (can(ctx, "students.view")) {
    const r = await listStudents(ctx, { q: term, pageSize: Math.max(limit, 5) });
    return { rows: r.rows.slice(0, limit).map(({ person_id, student_number, display_name, local_name, status }) => ({ person_id, student_number, display_name, local_name, status })), total: r.total };
  }
  if (!ctx.teachingSectionIds.length) return { rows: [], total: 0 };
  return ctxTx(ctx, async (tx) => {
    const rows = await many<StudentSearchRow>(
      tx,
      `select distinct sp.person_id, sp.student_number, p.display_name, p.local_name, sp.status
         from enrollments e join student_profiles sp on sp.person_id=e.person_id join people p on p.id=e.person_id
        where e.section_id = any($1::uuid[]) and e.start_date <= $2 and (e.end_date is null or e.end_date >= $2)
          and (lower(p.display_name) like $3 or lower(coalesce(p.local_name,'')) like $3 or lower(coalesce(p.latin_name,'')) like $3 or lower(sp.student_number) like $3)
        order by p.display_name limit 200`,
      [ctx.teachingSectionIds, ctx.today, likeTerm(term)],
    );
    return { rows: rows.slice(0, limit), total: rows.length };
  });
}

export interface GuardianCandidate {
  person_id: string;
  display_name: string;
  local_name: string | null;
  employee_number: string | null;
  student_number: string | null;
  is_guardian: boolean;
}

/**
 * Existing person records a staff member may choose when linking a guardian (for example a teacher
 * who is also a parent). Matching is shown for a human decision; records are never merged.
 */
export async function guardianCandidates(ctx: WorkspaceCtx, studentPersonId: string, q: string): Promise<GuardianCandidate[]> {
  assertCan(ctx, "guardians.manage");
  const term = nfc(q ?? "");
  if (term.length < 2) return [];
  return ctxTx(ctx, async (tx) => {
    const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [studentPersonId]);
    if (!sp) throw notFound();
    assertCampus(ctx, "guardians.manage", sp.campus_id);
    return many<GuardianCandidate>(
      tx,
      `select p.id as person_id, p.display_name, p.local_name, ep.employee_number, sp.student_number,
              exists (select 1 from guardian_links gl where gl.guardian_person_id=p.id and gl.revoked_at is null) as is_guardian
         from people p left join employee_profiles ep on ep.person_id=p.id left join student_profiles sp on sp.person_id=p.id
        where p.id <> $1
          and (lower(p.display_name) like $2 or lower(coalesce(p.local_name,'')) like $2 or lower(coalesce(ep.employee_number,'')) = $3)
        order by p.display_name limit 10`,
      [studentPersonId, likeTerm(term), term.toLowerCase()],
    );
  });
}
