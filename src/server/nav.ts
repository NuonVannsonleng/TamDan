import "server-only";
import type { WorkspaceCtx } from "./access/context";
import { can, moduleEnabled } from "./access/context";
import type { TFn } from "@/lib/i18n";
import { TEMPLATES, type ListKey } from "@/lib/templates";

export type IconName =
  | "home"
  | "dashboard"
  | "checklist"
  | "students"
  | "employees"
  | "guardians"
  | "classes"
  | "calendar"
  | "timetable"
  | "attendance"
  | "registers"
  | "inbox"
  | "megaphone"
  | "reports"
  | "settings"
  | "members"
  | "mail"
  | "audit"
  | "learners"
  | "gradebook"
  | "assignments"
  | "progression"
  | "registration"
  | "competencies"
  | "admissions"
  | "finance"
  | "invoices"
  | "feePlans"
  | "scholarships"
  | "payments"
  | "reconciliation"
  | "fees"
  | "staffAttendance"
  | "contracts"
  | "payroll"
  | "leave"
  | "leaveRequests"
  | "cover"
  | "library"
  | "inventory"
  | "transport"
  | "trips"
  | "dormitories"
  | "events"
  | "certificates"
  | "help"
  | "helpQueue"
  | "messages"
  | "notifications"
  | "subscription"
  | "integrations";

export interface NavItem {
  href: string;
  labelKey: string;
  /** The institution's own name for this list. Shown instead of labelKey. */
  label?: string;
  icon: IconName;
}
export interface NavGroup {
  key: string;
  labelKey: string;
  items: NavItem[];
}

const listKey = (ctx: WorkspaceCtx, k: ListKey) => (TEMPLATES[ctx.institution.type] ?? TEMPLATES.custom).lists[k];
const ownName = (ctx: WorkspaceCtx, k: ListKey) => ctx.institution.labels?.[k]?.trim() || undefined;
/** What this institution calls its students or classes in the menu. */
export const listName = (ctx: WorkspaceCtx, k: ListKey, t: TFn) => ownName(ctx, k) ?? t(listKey(ctx, k));

/** Only permitted, enabled destinations appear. The server still checks every page and action. */
export function buildNav(ctx: WorkspaceCtx): { groups: NavGroup[]; mobile: NavItem[] } {
  const base = `/w/${ctx.institution.slug}`;
  const m = (k: Parameters<typeof moduleEnabled>[1]) => moduleEnabled(ctx, k);
  const isTeacher = ctx.roles.has("teacher") && m("attendance");
  const isGuardian = ctx.guardianOf.length > 0;
  const groups: NavGroup[] = [];
  const named = (k: ListKey) => ({ labelKey: listKey(ctx, k), label: ownName(ctx, k) });

  const overview: NavItem[] = [];
  overview.push({ href: base, labelKey: "nav.home", icon: "home" });
  if (can(ctx, "institution.manage") && !ctx.institution.setup_completed_at)
    overview.push({ href: `${base}/setup`, labelKey: "nav.setup", icon: "checklist" });
  groups.push({ key: "overview", labelKey: "nav.overview", items: overview });

  const people: NavItem[] = [];
  if (m("students") && can(ctx, "students.view")) people.push({ href: `${base}/students`, ...named("students"), icon: "students" });
  if (m("employees") && can(ctx, "employees.view")) people.push({ href: `${base}/employees`, labelKey: "nav.employees", icon: "employees" });
  if (isGuardian) people.push({ href: `${base}/learners`, labelKey: "nav.learners", icon: "learners" });
  if (m("admissions") && can(ctx, "admissions.view")) people.push({ href: `${base}/admissions`, labelKey: "nav.admissions", icon: "admissions" });
  if (people.length) groups.push({ key: "people", labelKey: "nav.people", items: people });

  const academics: NavItem[] = [];
  if (m("academics") && (can(ctx, "academics.view") || ctx.isStudent))
    academics.push({ href: `${base}/timetable`, labelKey: "nav.timetable", icon: "timetable" });
  if (m("academics") && can(ctx, "academics.view")) academics.push({ href: `${base}/classes`, ...named("classes"), icon: "classes" });
  if (m("academics") && can(ctx, "academics.manage")) academics.push({ href: `${base}/calendar`, labelKey: "nav.calendar", icon: "calendar" });
  if (m("registration") && (ctx.isStudent || can(ctx, "registration.manage") || can(ctx, "academics.manage")))
    academics.push({ href: `${base}/registration`, labelKey: "nav.registration", icon: "registration" });
  if (academics.length) groups.push({ key: "academics", labelKey: "nav.academics", items: academics });

  const seesResults = ctx.isStudent || ctx.guardianOf.some((g) => g.canViewResults);
  const learning: NavItem[] = [];
  const gradebookStaff = can(ctx, "grades.enter") || can(ctx, "grades.view") || can(ctx, "grades.review") || can(ctx, "academics.manage");
  if (m("gradebook")) {
    if (ctx.isStudent) learning.push({ href: `${base}/my-results`, labelKey: "nav.myResults", icon: "gradebook" });
    const child = ctx.guardianOf.find((g) => g.canViewResults);
    if (child) learning.push({ href: `${base}/learners/${child.studentPersonId}/results`, labelKey: "nav.childResults", icon: "progression" });
    if (gradebookStaff) learning.push({ href: `${base}/gradebook`, labelKey: "nav.gradebook", icon: "gradebook" });
    if (can(ctx, "grades.review")) learning.push({ href: `${base}/gradebook/review`, labelKey: "nav.reviewQueue", icon: "checklist" });
    if (can(ctx, "grading.manage")) learning.push({ href: `${base}/gradebook/schemes`, labelKey: "nav.gradingSchemes", icon: "settings" });
  }
  if (m("assignments") && (ctx.isStudent || gradebookStaff)) learning.push({ href: `${base}/assignments`, labelKey: "nav.assignments", icon: "assignments" });
  if (m("progression") && can(ctx, "progression.manage")) learning.push({ href: `${base}/progression`, labelKey: "nav.progression", icon: "progression" });
  if (m("competencies") && (seesResults || can(ctx, "academics.manage") || can(ctx, "grades.view") || (can(ctx, "grades.enter") && ctx.teachingSectionIds.length > 0)))
    learning.push({ href: `${base}/competencies`, labelKey: "nav.competencies", icon: "competencies" });
  if (learning.length) groups.push({ key: "learning", labelKey: "nav.learning", items: learning });

  const attendance: NavItem[] = [];
  if (m("attendance") && (isTeacher || can(ctx, "attendance.view")))
    attendance.push({ href: `${base}/attendance`, labelKey: "nav.registers", icon: "registers" });
  if (m("attendance") && can(ctx, "dashboard.view") && can(ctx, "attendance.view")) attendance.push({ href: `${base}/dashboard`, labelKey: "nav.dashboard", icon: "dashboard" });
  if (m("attendance") && ctx.isStudent) attendance.push({ href: `${base}/my-attendance`, labelKey: "nav.myAttendance", icon: "attendance" });
  if (attendance.length) groups.push({ key: "attendance", labelKey: "nav.attendance", items: attendance });

  // Managers get the working page; other employees get their own record.
  const workforce: NavItem[] = [];
  if (m("leave")) {
    if (ctx.isEmployee) workforce.push({ href: `${base}/leave`, labelKey: "nav.myLeave", icon: "leave" });
    if (can(ctx, "leave.manage")) workforce.push({ href: `${base}/leave/requests`, labelKey: "nav.leave", icon: "leaveRequests" });
    if (can(ctx, "cover.manage")) workforce.push({ href: `${base}/cover`, labelKey: "nav.cover", icon: "cover" });
  }
  if (m("staffAttendance")) {
    if (can(ctx, "staffAttendance.manage")) workforce.push({ href: `${base}/staff-attendance`, labelKey: "nav.staffAttendance", icon: "staffAttendance" });
    else if (ctx.isEmployee) workforce.push({ href: `${base}/staff-attendance/mine`, labelKey: "workforce.attendance.mine", icon: "staffAttendance" });
  }
  if (m("contracts")) {
    if (can(ctx, "contracts.manage")) workforce.push({ href: `${base}/contracts`, labelKey: "nav.contracts", icon: "contracts" });
    else if (ctx.isEmployee) workforce.push({ href: `${base}/contracts/mine`, labelKey: "nav.myContract", icon: "contracts" });
  }
  // A payroll run shows everyone's pay, so it needs the permission for the whole institution.
  if (m("payroll") && ctx.scope.get("payroll.manage") === null) workforce.push({ href: `${base}/payroll`, labelKey: "nav.payroll", icon: "payroll" });
  if (workforce.length) groups.push({ key: "workforce", labelKey: "nav.workforce", items: workforce });

  const finance: NavItem[] = [];
  if (m("fees")) {
    if (can(ctx, "finance.view")) {
      finance.push({ href: `${base}/finance`, labelKey: "nav.financeOverview", icon: "finance" });
      finance.push({ href: `${base}/finance/invoices`, labelKey: "nav.invoices", icon: "invoices" });
      finance.push({ href: `${base}/finance/payments`, labelKey: "nav.payments", icon: "payments" });
      if (can(ctx, "payments.reconcile")) finance.push({ href: `${base}/finance/reconciliation`, labelKey: "nav.reconciliation", icon: "reconciliation" });
      finance.push({ href: `${base}/finance/plans`, labelKey: "nav.feePlans", icon: "feePlans" });
      finance.push({ href: `${base}/finance/scholarships`, labelKey: "nav.scholarships", icon: "scholarships" });
    }
    if (ctx.isStudent || ctx.guardianOf.some((g) => g.canViewFees)) finance.push({ href: `${base}/fees`, labelKey: "nav.myFees", icon: "fees" });
  }
  if (finance.length) groups.push({ key: "finance", labelKey: "nav.finance", items: finance });

  // Campus services: managers get the working page, everyone else their own view.
  const services: NavItem[] = [];
  const add = (path: string, labelKey: string, icon: IconName) => services.push({ href: `${base}${path}`, labelKey, icon });
  if (m("library") && (can(ctx, "library.manage") || ctx.isStudent || ctx.isEmployee)) add("/library", "nav.library", "library");
  if (m("inventory")) {
    if (can(ctx, "inventory.manage")) add("/inventory", "nav.inventory", "inventory");
    else if (ctx.isEmployee) add("/inventory/mine", "nav.myEquipment", "inventory");
  }
  if (m("transport")) {
    if (can(ctx, "transport.manage")) add("/transport", "nav.transport", "transport");
    if (can(ctx, "transport.manage") || ctx.isRouteStaff) add("/transport/trips", "nav.trips", "trips");
    if (ctx.isStudent || ctx.guardianOf.some((g) => g.canViewSchedule)) add("/transport/mine", "nav.myTransport", "transport");
  }
  if (m("dormitories")) {
    if (can(ctx, "dormitory.manage")) add("/dormitories", "nav.dormitories", "dormitories");
    if (ctx.isStudent) add("/dormitories/mine", "nav.myRoom", "dormitories");
  }
  if (m("certificates")) {
    if (can(ctx, "certificates.manage")) add("/certificates", "nav.certificates", "certificates");
    if (ctx.isStudent || (ctx.isEmployee && !can(ctx, "certificates.manage"))) add("/certificates/mine", "nav.myCertificates", "certificates");
  }
  if (services.length) groups.push({ key: "services", labelKey: "nav.services", items: services });

  const comm: NavItem[] = [{ href: `${base}/inbox`, labelKey: "nav.inbox", icon: "inbox" }];
  if (m("announcements") && can(ctx, "announcements.publish"))
    comm.push({ href: `${base}/announcements`, labelKey: "nav.announcements", icon: "megaphone" });
  if (m("events")) comm.push({ href: `${base}/events`, labelKey: "nav.events", icon: "events" });
  if (m("help")) {
    comm.push({ href: `${base}/help`, labelKey: "nav.help", icon: "help" });
    if (can(ctx, "help.manage") || ctx.helpTopicIds.length) comm.push({ href: `${base}/help/queue`, labelKey: "nav.helpQueue", icon: "helpQueue" });
  }
  if (m("messaging")) {
    if (can(ctx, "messaging.manage")) comm.push({ href: `${base}/messages`, labelKey: "nav.messages", icon: "messages" });
    comm.push({ href: `${base}/notifications`, labelKey: "nav.notifications", icon: "notifications" });
  }
  groups.push({ key: "communication", labelKey: "nav.communication", items: comm });

  if (m("reports") && can(ctx, "reports.view"))
    groups.push({ key: "reports", labelKey: "nav.reports", items: [{ href: `${base}/reports`, labelKey: "nav.reports", icon: "reports" }] });

  const settings: NavItem[] = [];
  if (can(ctx, "institution.manage")) settings.push({ href: `${base}/settings`, labelKey: "nav.institution", icon: "settings" });
  if (can(ctx, "members.view")) settings.push({ href: `${base}/settings/members`, labelKey: "nav.members", icon: "members" });
  if (can(ctx, "invitations.manage")) settings.push({ href: `${base}/settings/invitations`, labelKey: "nav.invitations", icon: "mail" });
  if (can(ctx, "audit.view")) settings.push({ href: `${base}/settings/audit`, labelKey: "nav.audit", icon: "audit" });
  if (m("integrations") && can(ctx, "integrations.manage")) settings.push({ href: `${base}/integrations`, labelKey: "nav.integrations", icon: "integrations" });
  if (can(ctx, "subscription.manage")) settings.push({ href: `${base}/subscription`, labelKey: "nav.subscription", icon: "subscription" });
  if (settings.length) groups.push({ key: "settings", labelKey: "nav.settings", items: settings });

  // Mobile: Today, Schedule, the role's main action, Inbox, More.
  const mobile: NavItem[] = [{ href: base, labelKey: "nav.home", icon: "home" }];
  if (m("academics") && (can(ctx, "academics.view") || ctx.isStudent))
    mobile.push({ href: `${base}/timetable`, labelKey: "nav.schedule", icon: "timetable" });
  if (isTeacher) mobile.push({ href: `${base}/attendance`, labelKey: "nav.takeAttendance", icon: "attendance" });
  else if (m("students") && can(ctx, "students.view")) mobile.push({ href: `${base}/students`, ...named("students"), icon: "students" });
  else if (ctx.isStudent || isGuardian) {
    // What families open most: scores and payments. The inbox stays one tap away in the top bar.
    if (!ctx.isStudent) mobile.push({ href: `${base}/learners`, labelKey: "nav.learners", icon: "learners" });
    const results = learning.find((i) => i.labelKey === "nav.myResults") ?? learning.find((i) => i.labelKey === "nav.childResults");
    if (results) mobile.push({ ...results, labelKey: "nav.results" });
    const fees = finance.find((i) => i.labelKey === "nav.myFees");
    if (fees) mobile.push({ ...fees, labelKey: "nav.payFees" });
    if (mobile.length < 4 && ctx.isStudent && m("attendance")) mobile.push({ href: `${base}/my-attendance`, labelKey: "nav.myAttendance", icon: "attendance" });
  }
  else if (m("fees") && can(ctx, "payments.record")) mobile.push({ href: `${base}/finance/payments`, labelKey: "nav.payments", icon: "payments" });
  else if (m("transport") && ctx.isRouteStaff) mobile.push({ href: `${base}/transport/trips`, labelKey: "nav.trips", icon: "trips" });
  else if (m("library") && can(ctx, "library.manage")) mobile.push({ href: `${base}/library`, labelKey: "nav.library", icon: "library" });
  else if (m("leave") && can(ctx, "leave.manage")) mobile.push({ href: `${base}/leave/requests`, labelKey: "nav.leave", icon: "leaveRequests" });
  else if (m("leave") && ctx.isEmployee) mobile.push({ href: `${base}/leave`, labelKey: "nav.myLeave", icon: "leave" });
  if (mobile.length < 4) mobile.push({ href: `${base}/inbox`, labelKey: "nav.inbox", icon: "inbox" });
  return { groups, mobile };
}
