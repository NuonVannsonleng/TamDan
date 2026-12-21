import "server-only";
// Options shared by the add and edit employee pages.
import type { WorkspaceCtx } from "@/server/access/context";
import { can, inCampusScope } from "@/server/access/context";
import { EMPLOYMENT_TYPES, JOB_TITLE_SUGGESTIONS, listDepartments, listEmployees } from "@/server/services/employees";
import { listCampuses } from "@/server/services/campuses";

export async function employeeFormOptions(ctx: WorkspaceCtx, perm: "employees.create" | "employees.edit", keepCampusIds: string[] = []) {
  const [campuses, departments, staff] = await Promise.all([
    listCampuses(ctx),
    listDepartments(ctx),
    can(ctx, "employees.view") ? listEmployees(ctx, { status: "active", pageSize: 200 }) : Promise.resolve({ rows: [] }),
  ]);
  return {
    campuses: campuses.filter((c) => inCampusScope(ctx, perm, c.id) || keepCampusIds.includes(c.id)),
    departments,
    supervisors: staff.rows.map((r) => ({ id: r.person_id, name: `${r.display_name} · ${r.job_title}` })),
    jobTitles: JOB_TITLE_SUGGESTIONS,
    employmentTypes: [...EMPLOYMENT_TYPES],
    canCreateDepartment: can(ctx, "employees.edit"),
  };
}
