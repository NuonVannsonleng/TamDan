// Employee records. Employment records are separate from login accounts: creating a staff record
// grants no system access. Private HR fields live in employee_hr_records (employees.hr only).
import { z } from "zod";
import { many, one } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, campusScope, can, ctxTx, type WorkspaceCtx } from "../access/context";
import { EMPLOYMENT_ROLES } from "@/lib/permissions";
import { addDays, isIsoDate } from "@/lib/dates";
import { audit } from "./audit";
import { likeTerm, nfc } from "./students";

const uuid = z.string().uuid();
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

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "volunteer", "other"] as const;
export const JOB_TITLE_SUGGESTIONS = ["Teacher", "Lecturer", "Trainer", "Office staff", "Librarian", "Cleaner", "Driver", "Security staff", "Accountant", "Counsellor"];

export interface EmployeeListRow {
  person_id: string;
  employee_number: string;
  display_name: string;
  local_name: string | null;
  job_title: string;
  is_educator: boolean;
  department_name: string | null;
  employment_type: string;
  status: string;
  campuses: string[];
  email: string | null;
  phone: string | null;
  account_status: "active" | "invited" | "none";
  active_classes: number;
}

export async function listEmployees(
  ctx: WorkspaceCtx,
  f: { q?: string; departmentId?: string; campusId?: string; status?: string; educators?: boolean; page?: number; pageSize?: number } = {},
) {
  assertCan(ctx, "employees.view");
  const scope = campusScope(ctx, "employees.view");
  const pageSize = Math.min(Math.max(f.pageSize ?? 25, 5), 200);
  const page = Math.max(f.page ?? 1, 1);
  const params: unknown[] = [ctx.today];
  const where: string[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replaceAll("$?", `$${params.length}`));
  };
  // Campus-scoped administrators see employees assigned to their campuses (or with no campus yet).
  if (scope) add("(exists (select 1 from employee_campuses ec where ec.person_id=ep.person_id and ec.campus_id = any($?::uuid[])) or not exists (select 1 from employee_campuses ec2 where ec2.person_id=ep.person_id))", scope);
  if (f.campusId) add("exists (select 1 from employee_campuses ec where ec.person_id=ep.person_id and ec.campus_id=$?)", f.campusId);
  if (f.departmentId) add("ep.department_id=$?", f.departmentId);
  if (f.status) add("ep.status=$?", f.status);
  if (f.educators) where.push("ep.is_educator");
  if (f.q) add("(lower(p.display_name) like $? or lower(coalesce(p.local_name,'')) like $? or lower(ep.employee_number) like $? or lower(ep.job_title) like $?)", likeTerm(f.q));
  const w = where.length ? `where ${where.join(" and ")}` : "";
  return ctxTx(ctx, async (tx) => {
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n from employee_profiles ep join people p on p.id=ep.person_id where $1::date is not null ${where.length ? "and " + where.join(" and ") : ""}`, params))!.n;
    const rows = await many<EmployeeListRow>(
      tx,
      `select ep.person_id, ep.employee_number, p.display_name, p.local_name, ep.job_title, ep.is_educator, d.name as department_name,
              ep.employment_type, ep.status, p.email, p.phone,
              coalesce((select array_agg(c.name order by c.name) from employee_campuses ec join campuses c on c.id=ec.campus_id where ec.person_id=ep.person_id), '{}') as campuses,
              case when exists (select 1 from memberships m where m.person_id=ep.person_id and m.status='active') then 'active'
                   when exists (select 1 from invitations i where i.person_id=ep.person_id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) then 'invited'
                   else 'none' end as account_status,
              (select count(*)::int from teaching_assignments ta where ta.person_id=ep.person_id and (ta.end_date is null or ta.end_date >= $1)) as active_classes
         from employee_profiles ep join people p on p.id=ep.person_id left join departments d on d.id=ep.department_id
         ${w} order by ep.status, p.display_name limit ${pageSize} offset ${(page - 1) * pageSize}`,
      params,
    );
    return { rows, total, page, pageSize };
  });
}

export interface EmployeeProfile {
  person_id: string;
  employee_number: string;
  display_name: string;
  local_name: string | null;
  latin_name: string | null;
  email: string | null;
  phone: string | null;
  job_title: string;
  is_educator: boolean;
  department_id: string | null;
  department_name: string | null;
  employment_type: string;
  start_date: string;
  end_date: string | null;
  supervisor_person_id: string | null;
  supervisor_name: string | null;
  status: string;
  campus_ids: string[];
  has_account: boolean;
  hr: { contract_reference: string | null; contract_end: string | null; private_notes: string | null } | null;
  assignments: { id: string; section_id: string; section_name: string; role: string; start_date: string; end_date: string | null }[];
}

export async function getEmployee(ctx: WorkspaceCtx, personId: string): Promise<EmployeeProfile> {
  const self = personId === ctx.personId;
  if (!self) assertCan(ctx, "employees.view");
  return ctxTx(ctx, async (tx) => {
    const e = await one<Omit<EmployeeProfile, "hr" | "assignments">>(
      tx,
      `select ep.person_id, ep.employee_number, p.display_name, p.local_name, p.latin_name, p.email, p.phone, ep.job_title, ep.is_educator,
              ep.department_id, d.name as department_name, ep.employment_type, ep.start_date, ep.end_date, ep.supervisor_person_id,
              sup.display_name as supervisor_name, ep.status, (p.user_id is not null) as has_account,
              coalesce((select array_agg(campus_id) from employee_campuses ec where ec.person_id=ep.person_id), '{}') as campus_ids
         from employee_profiles ep join people p on p.id=ep.person_id left join departments d on d.id=ep.department_id
         left join people sup on sup.id=ep.supervisor_person_id where ep.person_id=$1`,
      [personId],
    );
    if (!e) throw notFound();
    const scope = self ? null : campusScope(ctx, "employees.view");
    if (scope && e.campus_ids.length && !e.campus_ids.some((c) => scope.includes(c))) throw notFound();
    const hr = can(ctx, "employees.hr")
      ? ((await one<EmployeeProfile["hr"]>(tx, "select contract_reference, contract_end, private_notes from employee_hr_records where person_id=$1", [personId])) ?? {
          contract_reference: null,
          contract_end: null,
          private_notes: null,
        })
      : null;
    const assignments = await many<EmployeeProfile["assignments"][number]>(
      tx,
      "select ta.id, ta.section_id, s.name as section_name, ta.role, ta.start_date, ta.end_date from teaching_assignments ta join sections s on s.id=ta.section_id where ta.person_id=$1 order by ta.end_date nulls first, ta.start_date desc",
      [personId],
    );
    return { ...e, hr, assignments };
  });
}

const employeeSchema = z.object({
  employeeNumber: z.string().trim().min(1, "v.required").max(40),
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
  jobTitle: z.string().trim().min(1, "v.required").max(80),
  isEducator: z.coerce.boolean().default(false),
  departmentId: z
    .string()
    .uuid()
    .optional()
    .or(z.literal(""))
    .transform((v) => v || null),
  employmentType: z.enum(EMPLOYMENT_TYPES).default("full_time"),
  startDate: z
    .union([z.literal(""), isoDate])
    .optional()
    .transform((v) => v || null),
  supervisorPersonId: z
    .string()
    .uuid()
    .optional()
    .or(z.literal(""))
    .transform((v) => v || null),
  campusIds: z.array(uuid).default([]),
});

export type EmployeeInput = z.input<typeof employeeSchema>;

export async function insertEmployee(tx: import("../db").Queryable, ctx: WorkspaceCtx, d: z.output<typeof employeeSchema>, source: string) {
  const p = await one<{ id: string }>(
    tx,
    "insert into people (institution_id, display_name, local_name, latin_name, email, phone) values ($1,$2,$3,$4,$5,$6) returning id",
    [ctx.institution.id, nfc(d.displayName), d.localName, d.latinName, d.email, d.phone],
  );
  await tx.query(
    `insert into employee_profiles (institution_id, person_id, employee_number, job_title, is_educator, department_id, employment_type, start_date, supervisor_person_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.institution.id, p!.id, nfc(d.employeeNumber), d.jobTitle, d.isEducator, d.departmentId, d.employmentType, d.startDate ?? ctx.today, d.supervisorPersonId],
  );
  for (const c of d.campusIds) await tx.query("insert into employee_campuses (institution_id, person_id, campus_id) values ($1,$2,$3)", [ctx.institution.id, p!.id, c]);
  await audit(tx, ctx.institution.id, "employee.created", "person", p!.id, { source });
  return p!.id;
}

/**
 * Campus scope for employee changes: a campus-scoped administrator may only touch employees
 * assigned to their campuses (or not yet assigned) and only assign campuses they hold.
 */
async function assertEmployeeScope(tx: import("../db").Queryable, ctx: WorkspaceCtx, perm: "employees.create" | "employees.edit" | "employees.offboard" | "employees.hr", personId: string | null, newCampusIds: string[] = []) {
  const scope = campusScope(ctx, perm);
  if (scope === null) return;
  if (newCampusIds.some((c) => !scope.includes(c))) throw forbidden();
  if (!personId) return;
  const cur = await many<{ campus_id: string }>(tx, "select campus_id from employee_campuses where person_id=$1", [personId]);
  if (cur.length && !cur.some((c) => scope.includes(c.campus_id))) throw forbidden();
}

export async function createEmployee(ctx: WorkspaceCtx, input: unknown): Promise<{ personId: string }> {
  assertCan(ctx, "employees.create");
  const d = parse(employeeSchema, input);
  if (!d.campusIds.length) {
    const def = await ctxTx(ctx, (tx) => one<{ id: string }>(tx, "select id from campuses where is_default"));
    if (def) d.campusIds = [def.id];
  }
  try {
    return await ctxTx(ctx, async (tx) => {
      await assertEmployeeScope(tx, ctx, "employees.create", null, d.campusIds);
      return { personId: await insertEmployee(tx, ctx, d, "manual") };
    });
  } catch (e) {
    if (isUniqueViolation(e, "employee_profiles_institution_id_employee_number_key")) throw invalid({ employeeNumber: "people.error.employeeIdTaken" });
    throw e;
  }
}

export async function updateEmployee(ctx: WorkspaceCtx, personId: string, input: unknown) {
  assertCan(ctx, "employees.edit");
  const d = parse(employeeSchema, input);
  try {
    await ctxTx(ctx, async (tx) => {
      const cur = await one<Record<string, unknown>>(
        tx,
        "select p.display_name, p.email, p.phone, ep.job_title, ep.employee_number, ep.department_id, ep.employment_type, ep.is_educator, ep.supervisor_person_id from employee_profiles ep join people p on p.id=ep.person_id where ep.person_id=$1",
        [personId],
      );
      if (!cur) throw notFound();
      await assertEmployeeScope(tx, ctx, "employees.edit", personId, d.campusIds);
      await tx.query("update people set display_name=$2, local_name=$3, latin_name=$4, email=$5, phone=$6, updated_at=now() where id=$1", [
        personId,
        nfc(d.displayName),
        d.localName,
        d.latinName,
        d.email,
        d.phone,
      ]);
      await tx.query(
        "update employee_profiles set employee_number=$2, job_title=$3, is_educator=$4, department_id=$5, employment_type=$6, supervisor_person_id=$7, start_date=coalesce($8,start_date) where person_id=$1",
        [personId, nfc(d.employeeNumber), d.jobTitle, d.isEducator, d.departmentId, d.employmentType, d.supervisorPersonId, d.startDate],
      );
      await tx.query("delete from employee_campuses where person_id=$1", [personId]);
      for (const c of d.campusIds) await tx.query("insert into employee_campuses (institution_id, person_id, campus_id) values ($1,$2,$3)", [ctx.institution.id, personId, c]);
      const changed = Object.entries({ display_name: nfc(d.displayName), job_title: d.jobTitle, employee_number: d.employeeNumber, department_id: d.departmentId, employment_type: d.employmentType })
        .filter(([k, v]) => (cur[k] ?? null) !== v)
        .map(([k]) => k);
      await audit(tx, ctx.institution.id, "employee.updated", "person", personId, { fields: changed });
    });
  } catch (e) {
    if (isUniqueViolation(e, "employee_profiles_institution_id_employee_number_key")) throw invalid({ employeeNumber: "people.error.employeeIdTaken" });
    throw e;
  }
}

export async function updateHrRecord(ctx: WorkspaceCtx, personId: string, input: unknown) {
  assertCan(ctx, "employees.hr");
  const d = parse(z.object({ contractReference: optText(80), contractEnd: z.union([z.literal(""), isoDate]).optional().transform((v) => v || null), privateNotes: optText(2000) }), input);
  await ctxTx(ctx, async (tx) => {
    if (!(await one(tx, "select 1 from employee_profiles where person_id=$1", [personId]))) throw notFound();
    await assertEmployeeScope(tx, ctx, "employees.hr", personId);
    await tx.query(
      `insert into employee_hr_records (institution_id, person_id, contract_reference, contract_end, private_notes) values ($1,$2,$3,$4,$5)
       on conflict (institution_id, person_id) do update set contract_reference=excluded.contract_reference, contract_end=excluded.contract_end, private_notes=excluded.private_notes, updated_at=now()`,
      [ctx.institution.id, personId, d.contractReference, d.contractEnd, d.privateNotes],
    );
    await audit(tx, ctx.institution.id, "employee.hr_updated", "person", personId, {});
  });
}

export async function listDepartments(ctx: WorkspaceCtx) {
  return ctxTx(ctx, (tx) => many<{ id: string; name: string }>(tx, "select id, name from departments order by name"));
}

export async function createDepartment(ctx: WorkspaceCtx, name: string) {
  assertCan(ctx, "employees.edit");
  const n = name.trim().normalize("NFC");
  if (!n) throw invalid({ name: "v.required" });
  try {
    return await ctxTx(ctx, (tx) => one<{ id: string }>(tx, "insert into departments (institution_id, name) values ($1,$2) returning id", [ctx.institution.id, n]));
  } catch (e) {
    if (isUniqueViolation(e)) throw invalid({ name: "people.error.departmentExists" });
    throw e;
  }
}

/** Classes that still need a new teacher if this person leaves on the effective date. */
export async function offboardingPreview(ctx: WorkspaceCtx, personId: string) {
  assertCan(ctx, "employees.offboard");
  return ctxTx(ctx, async (tx) => {
    if (!(await one(tx, "select 1 from employee_profiles where person_id=$1", [personId]))) throw notFound();
    const classes = await many<{ assignment_id: string; section_id: string; section_name: string; other_teachers: number }>(
      tx,
      `select ta.id as assignment_id, s.id as section_id, s.name as section_name,
              (select count(*)::int from teaching_assignments t2 where t2.section_id=s.id and t2.person_id<>ta.person_id and t2.end_date is null) as other_teachers
         from teaching_assignments ta join sections s on s.id=ta.section_id where ta.person_id=$1 and ta.end_date is null and s.archived_at is null order by s.name`,
      [personId],
    );
    const roles = await many<{ role: string }>(
      tx,
      "select g.role from role_grants g join memberships m on m.id=g.membership_id where m.person_id=$1 and g.revoked_at is null",
      [personId],
    );
    return { classes, roles: roles.map((r) => r.role) };
  });
}

/**
 * Offboard an employee at the effective date (default today = immediately): end teaching
 * assignments, revoke employment-related role grants and outstanding staff invitations, and
 * preserve teaching history. Independent student, guardian and owner access stays intact.
 */
export async function offboardEmployee(ctx: WorkspaceCtx, personId: string, input: unknown) {
  assertCan(ctx, "employees.offboard");
  const d = parse(z.object({ effectiveDate: z.union([z.literal(""), isoDate]).optional().transform((v) => v || null), reason: optText(300) }), input);
  const eff = d.effectiveDate ?? ctx.today;
  await ctxTx(ctx, async (tx) => {
    const e = await one<{ status: string }>(tx, "select status from employee_profiles where person_id=$1 for update", [personId]);
    if (!e) throw notFound();
    if (e.status === "offboarded") throw conflict("people.error.alreadyOffboarded");
    await assertEmployeeScope(tx, ctx, "employees.offboard", personId);
    if (personId === ctx.personId) throw invalid({ _: "v.notYourself" });
    // Last day of work is the day before the effective date.
    await tx.query("update teaching_assignments set end_date = greatest(start_date - 1, $2::date - 1), ended_reason='offboarded' where person_id=$1 and (end_date is null or end_date >= $2)", [
      personId,
      eff,
    ]);
    if (eff <= ctx.today) {
      await tx.query(
        `update role_grants set revoked_at=now(), revoked_by=$3 where revoked_at is null and role = any($2::text[])
           and membership_id in (select id from memberships where person_id=$1)`,
        [personId, EMPLOYMENT_ROLES, ctx.user.id],
      );
      await tx.query(
        "update invitations set revoked_at=now(), revoked_by=$3 where person_id=$1 and accepted_at is null and revoked_at is null and role = any($2::text[])",
        [personId, EMPLOYMENT_ROLES, ctx.user.id],
      );
      // End the membership only if nothing else (guardian, student, owner) remains.
      await tx.query(
        `update memberships m set status='ended', ended_at=now() where m.person_id=$1 and m.status='active'
           and not exists (select 1 from role_grants g where g.membership_id=m.id and g.revoked_at is null)`,
        [personId],
      );
    }
    await tx.query("update employee_profiles set status='offboarded', end_date=$2, offboarded_at=now() where person_id=$1", [personId, addDays(eff, -1)]);
    await audit(tx, ctx.institution.id, "employee.offboarded", "person", personId, { effectiveDate: eff, reason: d.reason });
  });
}

export interface EmployeeInvitationRow {
  id: string;
  email: string;
  role: string;
  expires_at: Date;
  created_at: Date;
  status: "pending" | "accepted" | "revoked" | "expired";
}

/** Invitations sent for this employee record (invitation status on the profile). */
export async function employeeInvitations(ctx: WorkspaceCtx, personId: string): Promise<EmployeeInvitationRow[]> {
  if (personId !== ctx.personId) assertCan(ctx, "employees.view");
  return ctxTx(ctx, (tx) =>
    many<EmployeeInvitationRow>(
      tx,
      `select i.id, i.email, i.role, i.expires_at, i.created_at,
              case when i.accepted_at is not null then 'accepted'
                   when i.revoked_at is not null then 'revoked'
                   when i.expires_at <= now() then 'expired' else 'pending' end as status
         from invitations i where i.person_id=$1 order by i.created_at desc limit 20`,
      [personId],
    ),
  );
}
