// Named permissions and role presets (spec section 4). Shared by server and client:
// the client uses it only to decide what navigation to show; the server re-checks every operation.

export const PERMISSIONS = [
  "institution.manage", // settings, labels, modules, campuses
  "ownership.manage", // owner grants and ownership transfer
  "members.view",
  "members.manage", // grant / revoke roles
  "invitations.manage",
  "audit.view",
  "dashboard.view",
  "students.view",
  "students.create",
  "students.edit",
  "students.archive", // withdraw, graduate, archive, restore
  "students.enroll", // enroll, transfer
  "students.import",
  "students.sensitive", // birth date, emergency contacts
  "guardians.manage", // verify / revoke guardian links
  "employees.view",
  "employees.create",
  "employees.edit",
  "employees.offboard",
  "employees.import",
  "employees.hr", // private HR fields
  "academics.view",
  "academics.manage", // periods, programs, courses, sections, rooms, schedules, teaching assignments
  "attendance.take", // assigned sections only
  "attendance.view", // registers within scope
  "attendance.correct",
  "announcements.publish",
  "reports.view",
  "reports.export",
  // Phase 2: learning and academic progress
  "grading.manage", // grading schemes and bands
  "grades.enter", // assessments and results for assigned sections only
  "grades.view", // all results within campus scope
  "grades.review", // approve, return, publish and amend results
  "progression.manage", // finalize course results, report cards, transcripts, promotion
  "registration.manage", // registration windows, prerequisites, add/drop overrides
  "admissions.view",
  "admissions.manage", // cycles, decisions, enrolling accepted applicants
  // Phase 3: workforce and finance
  "leave.manage", // leave types, allowances, decisions; sees private leave reasons
  "cover.manage", // arrange substitutes for class sessions; never sees leave reasons
  "staffAttendance.manage",
  "contracts.manage",
  "payroll.manage", // pay components, payroll runs, export
  "finance.view", // invoices, receipts, balances and the billing view of a learner
  "fees.manage", // fee plans, scholarships, invoices, adjustments
  "payments.record",
  "payments.reverse",
  "payments.reconcile",
  // Phase 4: campus services and communication
  "library.manage", // catalogue, loans, holds and lending rules
  "inventory.manage", // stock, tagged equipment and who holds it
  "transport.manage", // vehicles, routes, riders and trips
  "dormitory.manage", // buildings, rooms and stays
  "events.manage",
  "certificates.manage", // templates, issuing, revoking
  "help.manage", // topics and every request that is not confidential
  "messaging.manage", // send email and opt-in messages, see delivery results
  // Phase 5: platform growth. Owner only: money the institution owes TamDan, and data leaving it.
  "subscription.manage", // plan, trial, TamDan invoices
  "integrations.manage", // API keys and webhooks
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  "owner",
  "director",
  "registrar",
  "hr_officer",
  "teacher",
  "staff",
  "student",
  "guardian",
  "finance_officer",
  "librarian",
  "services_officer",
] as const;
export type Role = (typeof ROLES)[number];

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: ALL,
  director: [
    "members.view",
    "members.manage",
    "invitations.manage",
    "audit.view",
    "dashboard.view",
    "students.view",
    "students.create",
    "students.edit",
    "students.archive",
    "students.enroll",
    "students.import",
    "students.sensitive",
    "guardians.manage",
    "employees.view",
    "employees.create",
    "employees.edit",
    "employees.offboard",
    "employees.import",
    "academics.view",
    "academics.manage",
    "attendance.take",
    "attendance.view",
    "attendance.correct",
    "announcements.publish",
    "reports.view",
    "reports.export",
    "grading.manage",
    "grades.enter",
    "grades.view",
    "grades.review",
    "progression.manage",
    "registration.manage",
    "admissions.view",
    "admissions.manage",
    // HR and finance permissions stay separate (spec section 4); directors only arrange cover.
    "cover.manage",
    "library.manage",
    "inventory.manage",
    "transport.manage",
    "dormitory.manage",
    "events.manage",
    "certificates.manage",
    "help.manage",
    "messaging.manage",
  ],
  registrar: [
    "members.view",
    "dashboard.view",
    "students.view",
    "students.create",
    "students.edit",
    "students.archive",
    "students.enroll",
    "students.import",
    "students.sensitive",
    "guardians.manage",
    "academics.view",
    "attendance.view",
    "reports.view",
    "reports.export",
    "grades.view",
    "grades.review",
    "progression.manage",
    "registration.manage",
    "admissions.view",
    "admissions.manage",
    "certificates.manage",
  ],
  hr_officer: [
    "members.view",
    "employees.view",
    "employees.create",
    "employees.edit",
    "employees.offboard",
    "employees.import",
    "employees.hr",
    "reports.view",
    "leave.manage",
    "cover.manage",
    "staffAttendance.manage",
    "contracts.manage",
    "payroll.manage",
  ],
  // Teachers' student and attendance access is further limited to assigned sections.
  teacher: ["attendance.take", "academics.view", "grades.enter"],
  staff: [],
  student: [],
  guardian: [],
  // Also the cashier. Sees only the billing view of a learner, never the student record.
  finance_officer: ["finance.view", "fees.manage", "payments.record", "payments.reverse", "payments.reconcile"],
  // Campus services. Neither role opens student or employee records: service screens show only a
  // name, number and class, plus what that service itself needs.
  librarian: ["library.manage"],
  services_officer: ["inventory.manage", "transport.manage", "dormitory.manage", "events.manage", "help.manage"],
};

/** Roles whose holders get the self-service portal (own schedule, attendance, inbox). */
export const SELF_SERVICE_ROLES: Role[] = ["student", "guardian", "staff"];

/** Roles that come from an employment relationship and end at offboarding. */
export const EMPLOYMENT_ROLES: Role[] = ["director", "registrar", "hr_officer", "teacher", "staff", "finance_officer", "librarian", "services_officer"];

export function permissionsForRoles(roles: Iterable<Role>): Set<Permission> {
  const s = new Set<Permission>();
  for (const r of roles) for (const p of ROLE_PERMISSIONS[r]) s.add(p);
  return s;
}

/**
 * A user may grant a role only when they hold every permission of that role, in a scope at
 * least as wide as the grant. Only owners may grant the owner role.
 */
export function canGrantRole(
  granter: { roles: { role: Role; campusId: string | null }[] },
  role: Role,
  campusId: string | null,
): boolean {
  const isOwner = granter.roles.some((r) => r.role === "owner");
  if (role === "owner") return isOwner;
  if (isOwner) return true;
  const covering = granter.roles.filter((r) => r.campusId === null || (campusId !== null && r.campusId === campusId));
  const held = permissionsForRoles(covering.map((r) => r.role));
  if (!held.has("members.manage") && !held.has("invitations.manage")) return false;
  return ROLE_PERMISSIONS[role].every((p) => held.has(p));
}
