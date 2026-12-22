// The narrow view of a person that campus services may use (phase 4): enough to pick the right
// borrower, rider or resident, and nothing else. Contact details, birth dates and records stay out.
import { many, type Queryable } from "../db";
import { notFound } from "../errors";
import { campusScope, ctxTx, type WorkspaceCtx } from "../access/context";
import type { Permission } from "@/lib/permissions";

export type PersonKind = "learner" | "employee";
export interface ServicePerson {
  person_id: string;
  kind: PersonKind;
  display_name: string;
  local_name: string | null;
  number: string;
  /** Learners: current classes. Employees: job title. */
  detail: string | null;
  campus_ids: string[];
  user_id: string | null;
}

const PEOPLE = `
  with x as (
    select sp.person_id, 'learner' as kind, sp.student_number as number, array[sp.campus_id]::text[] as campus_ids,
           (select string_agg(distinct s.name, ', ') from enrollments e join sections s on s.id=e.section_id
             where e.person_id=sp.person_id and e.start_date <= $1 and (e.end_date is null or e.end_date >= $1)) as detail
      from student_profiles sp where sp.status='active'
    union all
    select ep.person_id, 'employee', ep.employee_number,
           coalesce((select array_agg(ec.campus_id::text) from employee_campuses ec where ec.person_id=ep.person_id), '{}'), ep.job_title
      from employee_profiles ep where ep.status='active' or ep.end_date >= $1
  )
  select x.person_id, x.kind, p.display_name, p.local_name, x.number, x.detail, x.campus_ids,
         (select m.user_id from memberships m where m.person_id=x.person_id and m.status='active' limit 1) as user_id
    from x join people p on p.id=x.person_id
   where x.kind = any($2::text[]) and ($3::text[] is null or x.campus_ids && $3::text[])`;

/** Current learners and employees matching a name or number, within the permission's campuses. */
export async function findServicePeople(ctx: WorkspaceCtx, permission: Permission, q: string, kinds: PersonKind[], limit = 10): Promise<ServicePerson[]> {
  const scope = campusScope(ctx, permission);
  const term = q.trim().slice(0, 80);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
  return ctxTx(ctx, (tx) =>
    many<ServicePerson>(
      tx,
      `${PEOPLE} and (p.display_name ilike $4 or p.local_name ilike $4 or p.latin_name ilike $4 or x.number ilike $4) order by lower(p.display_name), x.number limit $5`,
      [ctx.today, kinds, scope, like, limit],
    ),
  );
}

/** One current person in scope, or "not found". Someone who is both learner and employee is a learner here. */
export async function servicePerson(tx: Queryable, ctx: WorkspaceCtx, permission: Permission, personId: string, kinds: PersonKind[]): Promise<ServicePerson> {
  const rows = await many<ServicePerson>(tx, `${PEOPLE} and x.person_id=$4 order by x.kind desc`, [ctx.today, kinds, campusScope(ctx, permission), personId]);
  if (!rows[0]) throw notFound();
  return rows[0];
}
