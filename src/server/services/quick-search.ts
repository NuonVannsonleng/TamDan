import "server-only";
// The quick search box (Ctrl+K) and the search page look in the same places with the same rules. Each
// service below applies the caller's permissions and campuses; nothing outside the institution is read.
import { can, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { searchStudents } from "./students";
import { listEmployees } from "./employees";
import { listSections } from "./academics";

export interface QuickPerson {
  kind: "student" | "employee";
  id: string;
  name: string;
  localName: string | null;
  detail: string;
  status: string;
}
export interface QuickResults {
  people: QuickPerson[];
  classes: { id: string; name: string; detail: string }[];
  /** More was found than fits in the box. */
  more: boolean;
}

export function searchScope(ctx: WorkspaceCtx) {
  return {
    students: moduleEnabled(ctx, "students") && (can(ctx, "students.view") || ctx.teachingSectionIds.length > 0),
    employees: moduleEnabled(ctx, "employees") && can(ctx, "employees.view"),
    classes: moduleEnabled(ctx, "academics") && can(ctx, "academics.view"),
  };
}

const EACH = 5;

export async function quickSearch(ctx: WorkspaceCtx, text: string): Promise<QuickResults> {
  const q = text.normalize("NFC").trim().slice(0, 100);
  if (!q) return { people: [], classes: [], more: false };
  const see = searchScope(ctx);
  const [students, employees, classes] = await Promise.all([
    see.students ? searchStudents(ctx, q, EACH) : null,
    see.employees ? listEmployees(ctx, { q, pageSize: EACH }) : null,
    see.classes ? listSections(ctx, { q }) : null,
  ]);
  return {
    people: [
      ...(students?.rows ?? []).map((s) => ({ kind: "student" as const, id: s.person_id, name: s.display_name, localName: s.local_name, detail: s.student_number, status: s.status })),
      ...(employees?.rows ?? []).slice(0, EACH).map((e) => ({ kind: "employee" as const, id: e.person_id, name: e.display_name, localName: e.local_name, detail: e.job_title, status: e.status })),
    ],
    classes: (classes ?? []).slice(0, EACH).map((c) => ({ id: c.id, name: c.name, detail: c.course_name ?? c.period_name ?? "" })),
    more: (students?.total ?? 0) > EACH || (employees?.total ?? 0) > EACH || (classes?.length ?? 0) > EACH,
  };
}
