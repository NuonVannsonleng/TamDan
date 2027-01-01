// The short guide of each role (the "Guide" page). The texts are in messages/*/guide.json.
// A step names a button or a page as [[message.key]], so the guide always says what the screen says,
// in both languages. [[list.students]] and [[list.classes]] are the institution's own names.
import type { IconName } from "@/server/nav";
import type { ModuleKey } from "./templates";
import type { Role } from "./permissions";

export interface GuideTask {
  key: string;
  icon: IconName;
  /** Where the task starts, inside the workspace. Or a page outside it, such as /account. */
  path: string;
  steps: number;
  module?: ModuleKey;
}

const task = (key: string, icon: IconName, path: string, steps: number, module?: ModuleKey): GuideTask => ({ key, icon, path, steps, module });

const T = {
  setup: task("setup", "checklist", "/setup", 4),
  invite: task("invite", "mail", "/settings/invitations", 3),
  importStudents: task("importStudents", "students", "/students/import", 3, "students"),
  addStudent: task("addStudent", "students", "/students/new", 3, "students"),
  guardian: task("guardian", "learners", "/students", 4, "students"),
  classes: task("classes", "classes", "/classes", 4, "academics"),
  news: task("news", "megaphone", "/announcements", 3, "announcements"),
  today: task("today", "dashboard", "/dashboard", 2, "attendance"),
  correct: task("correct", "registers", "/attendance", 3, "attendance"),
  review: task("review", "progression", "/gradebook/review", 3, "gradebook"),
  cover: task("cover", "cover", "/cover", 2, "leave"),
  attendance: task("attendance", "attendance", "/attendance", 3, "attendance"),
  offline: task("offline", "registers", "/attendance#offline", 4, "offlineAttendance"),
  marks: task("marks", "gradebook", "/gradebook", 3, "gradebook"),
  homework: task("homework", "assignments", "/gradebook", 3, "assignments"),
  addEmployee: task("addEmployee", "employees", "/employees/new", 2, "employees"),
  decideLeave: task("decideLeave", "leaveRequests", "/leave/requests", 3, "leave"),
  staffSheet: task("staffSheet", "staffAttendance", "/staff-attendance", 3, "staffAttendance"),
  askLeave: task("askLeave", "leave", "/leave", 3, "leave"),
  trips: task("trips", "trips", "/transport/trips", 3, "transport"),
  event: task("event", "events", "/events/new", 3, "events"),
  bed: task("bed", "dormitories", "/dormitories/assign", 3, "dormitories"),
  invoice: task("invoice", "invoices", "/finance/invoices/new", 3, "fees"),
  payment: task("payment", "payments", "/finance/payments/new", 4, "fees"),
  lend: task("lend", "library", "/library", 2, "library"),
  takeBack: task("takeBack", "library", "/library", 2, "library"),
  timetable: task("timetable", "timetable", "/timetable", 2, "academics"),
  myAttendance: task("myAttendance", "attendance", "/my-attendance", 2, "attendance"),
  myResults: task("myResults", "gradebook", "/my-results", 2, "gradebook"),
  handIn: task("handIn", "assignments", "/assignments", 3, "assignments"),
  child: task("child", "learners", "/learners", 3),
  pay: task("pay", "fees", "/fees", 3, "fees"),
  inbox: task("inbox", "inbox", "/inbox", 2),
  notices: task("notices", "messages", "/notifications", 3, "messaging"),
  account: task("account", "settings", "/account", 3),
  phone: task("phone", "home", "", 3),
  feedback: task("feedback", "messages", "/feedback", 2),
} as const;

const EVERYONE: readonly GuideTask[] = [T.inbox, T.phone, T.account, T.feedback];

export const GUIDES: Record<Role, readonly GuideTask[]> = {
  owner: [T.setup, T.classes, T.importStudents, T.invite, T.news, T.today, T.review, ...EVERYONE],
  director: [T.today, T.invite, T.news, T.correct, T.classes, T.cover, T.review, ...EVERYONE],
  registrar: [T.addStudent, T.importStudents, T.guardian, T.review, T.askLeave, ...EVERYONE],
  hr_officer: [T.addEmployee, T.staffSheet, T.decideLeave, T.cover, ...EVERYONE],
  teacher: [T.attendance, T.offline, T.timetable, T.marks, T.homework, T.askLeave, T.notices, ...EVERYONE],
  staff: [T.trips, T.askLeave, ...EVERYONE],
  student: [T.timetable, T.myResults, T.handIn, T.myAttendance, T.pay, T.notices, ...EVERYONE],
  guardian: [T.child, T.pay, T.notices, ...EVERYONE],
  finance_officer: [T.invoice, T.payment, T.askLeave, ...EVERYONE],
  librarian: [T.lend, T.takeBack, T.askLeave, ...EVERYONE],
  services_officer: [T.trips, T.bed, T.event, T.askLeave, ...EVERYONE],
};
/** Pages that are not inside a workspace. */
export const OUTSIDE = ["/account"];

/** The tasks of a role for an institution that uses only some modules. */
export function guideFor(role: Role, moduleOn: (m: ModuleKey) => boolean): GuideTask[] {
  return GUIDES[role].filter((g) => !g.module || moduleOn(g.module));
}

const REF = /\[\[([\w.]+)\]\]/;
/** Text and references in turn: "Press [[common.save]] now" → ["Press ", {ref: "common.save"}, " now"]. */
export function guideParts(text: string): (string | { ref: string })[] {
  return text.split(new RegExp(REF, "g")).map((s, i) => (i % 2 ? { ref: s } : s)).filter((s) => s !== "");
}
