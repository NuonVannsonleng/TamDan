// Institution templates (spec section 3). Labels are display-only: renaming "Grade" to "Level"
// never changes the underlying relationships (programs, sections, enrollments).

export const INSTITUTION_TYPES = ["school", "university", "vocational", "language", "custom"] as const;
export type InstitutionType = (typeof INSTITUTION_TYPES)[number];

export const LABEL_KEYS = ["year", "term", "program", "course", "section", "homeroom", "student", "educator", "session"] as const;
export type LabelKey = (typeof LABEL_KEYS)[number];
/** Names of whole lists, for the menu and page titles. Plurals can't be built from a label, so they are named separately. */
export const LIST_KEYS = ["students", "classes"] as const;
export type ListKey = (typeof LIST_KEYS)[number];

export const MODULES = [
  "students",
  "employees",
  "academics",
  "attendance",
  "announcements",
  "reports",
  // Phase 2: learning and academic progress
  "gradebook", // grading schemes, assessments, results review and publishing
  "assignments", // learner submissions (needs gradebook)
  "progression", // final results, report cards, transcripts, promotion (needs gradebook)
  "registration", // prerequisites, add/drop windows, credit limits
  "competencies", // vocational competency records
  "admissions", // admission cycles and applications
  // Phase 3: workforce and finance. Off until the owner turns them on.
  "leave", // leave types, requests, approvals, cover
  "staffAttendance", // daily staff attendance
  "contracts", // employment contracts
  "payroll", // pay components, payroll runs and export (needs contracts)
  "fees", // fee plans, scholarships, invoices, payments, receipts, reconciliation
  // Phase 4: campus services and communication. Off until the owner turns them on.
  "library", // catalogue, copies, loans, holds
  "inventory", // stock and tagged equipment
  "transport", // vehicles, routes, riders, trips
  "dormitories", // buildings, rooms, stays
  "events", // events, registration, attendance
  "certificates", // templates, issued certificates, public verification
  "help", // help requests
  "messaging", // email and opt-in messages with delivery results
  // Phase 5: platform growth. Off until the owner turns them on.
  "offlineAttendance", // take today's registers without a connection (part of attendance)
  "integrations", // read-only API, calendar addresses, webhooks
] as const;
export type ModuleKey = (typeof MODULES)[number];

/** Modules that start switched off in every new institution. */
export const OPTIONAL_MODULES: readonly ModuleKey[] = [
  "admissions",
  "leave",
  "staffAttendance",
  "contracts",
  "payroll",
  "fees",
  "library",
  "inventory",
  "transport",
  "dormitories",
  "events",
  "certificates",
  "help",
  "messaging",
  "offlineAttendance",
  "integrations",
];

/** Included in every TamDan plan. All other modules depend on the plan. */
export const CORE_MODULES: readonly ModuleKey[] = ["students", "employees", "academics", "attendance", "announcements", "reports", "offlineAttendance"];

/** Enough for a small school to begin with: people, timetable, attendance and news. */
export const BASIC_MODULES: readonly ModuleKey[] = ["students", "employees", "academics", "attendance", "announcements", "reports"];

/** How plan pages group the modules that depend on the plan. */
export const PLAN_MODULE_GROUPS: { key: string; modules: readonly ModuleKey[] }[] = [
  { key: "learning", modules: ["gradebook", "assignments", "progression", "registration", "competencies", "admissions"] },
  { key: "workforce", modules: ["leave", "staffAttendance", "contracts", "payroll"] },
  { key: "finance", modules: ["fees"] },
  { key: "services", modules: ["library", "inventory", "transport", "dormitories", "events", "certificates", "help", "messaging"] },
  { key: "integrations", modules: ["integrations"] },
];
export const PLAN_MODULES: readonly ModuleKey[] = PLAN_MODULE_GROUPS.flatMap((g) => g.modules);

/** modules = null means every module, including ones added later. */
export function planIncludes(modules: readonly string[] | null, m: ModuleKey): boolean {
  return modules === null || CORE_MODULES.includes(m) || modules.includes(m);
}

export type SectionKind = "homeroom" | "section" | "cohort" | "group";
export type PeriodKind = "year" | "term" | "semester" | "intake";

export interface Template {
  /** i18n keys of default labels; the institution may override each with its own text. */
  labels: Record<LabelKey, string>;
  lists: Record<ListKey, string>;
  /** Structure preview shown in setup step 2 (i18n keys). */
  structure: string[];
  defaultSectionKind: SectionKind;
  topPeriodKind: PeriodKind;
  subPeriodKind: PeriodKind | null;
  programKind: "grade" | "program" | "trade" | "level";
  /** Homeroom-style daily register vs. per-session course attendance. */
  dailyRegister: boolean;
  usesCredits: boolean;
  enrollmentNote: string;
}

export const TEMPLATES: Record<InstitutionType, Template> = {
  school: {
    labels: {
      year: "label.academicYear",
      term: "label.term",
      program: "label.grade",
      course: "label.subject",
      section: "label.class",
      homeroom: "label.homeroom",
      student: "label.student",
      educator: "label.teacher",
      session: "label.lesson",
    },
    lists: { students: "nav.students", classes: "nav.classes" },
    structure: ["label.academicYear", "label.term", "label.grade", "label.homeroom", "label.subject"],
    defaultSectionKind: "homeroom",
    topPeriodKind: "year",
    subPeriodKind: "term",
    programKind: "grade",
    dailyRegister: true,
    usesCredits: false,
    enrollmentNote: "template.school.enrollment",
  },
  university: {
    labels: {
      year: "label.academicYear",
      term: "label.semester",
      program: "label.program",
      course: "label.course",
      section: "label.section",
      homeroom: "label.section",
      student: "label.student",
      educator: "label.lecturer",
      session: "label.classMeeting",
    },
    lists: { students: "nav.students", classes: "nav.classes" },
    structure: ["label.faculty", "label.department", "label.program", "label.semester", "label.course", "label.section"],
    defaultSectionKind: "section",
    topPeriodKind: "year",
    subPeriodKind: "semester",
    programKind: "program",
    dailyRegister: false,
    usesCredits: true,
    enrollmentNote: "template.university.enrollment",
  },
  vocational: {
    labels: {
      year: "label.intake",
      term: "label.module",
      program: "label.trade",
      course: "label.module",
      section: "label.cohort",
      homeroom: "label.cohort",
      student: "label.trainee",
      educator: "label.trainer",
      session: "label.practicalSession",
    },
    lists: { students: "nav.trainees", classes: "nav.cohorts" },
    structure: ["label.trade", "label.intake", "label.cohort", "label.module", "label.practicalSession"],
    defaultSectionKind: "cohort",
    topPeriodKind: "intake",
    subPeriodKind: null,
    programKind: "trade",
    dailyRegister: false,
    usesCredits: false,
    enrollmentNote: "template.vocational.enrollment",
  },
  language: {
    labels: {
      year: "label.intake",
      term: "label.term",
      program: "label.level",
      course: "label.course",
      section: "label.group",
      homeroom: "label.group",
      student: "label.student",
      educator: "label.teacher",
      session: "label.session",
    },
    lists: { students: "nav.students", classes: "nav.groups" },
    structure: ["label.level", "label.course", "label.group", "label.session"],
    defaultSectionKind: "group",
    topPeriodKind: "intake",
    subPeriodKind: null,
    programKind: "level",
    dailyRegister: false,
    usesCredits: false,
    enrollmentNote: "template.language.enrollment",
  },
  custom: {
    labels: {
      year: "label.academicYear",
      term: "label.term",
      program: "label.program",
      course: "label.course",
      section: "label.group",
      homeroom: "label.group",
      student: "label.student",
      educator: "label.educator",
      session: "label.session",
    },
    lists: { students: "nav.students", classes: "nav.classes" },
    structure: ["label.program", "label.course", "label.group", "label.session"],
    defaultSectionKind: "group",
    topPeriodKind: "year",
    subPeriodKind: "term",
    programKind: "program",
    dailyRegister: false,
    usesCredits: false,
    enrollmentNote: "template.custom.enrollment",
  },
};

/** Modules a new institution starts with. The owner can switch any module on or off later. */
export function defaultModules(type?: InstitutionType): Record<ModuleKey, boolean> {
  const mods = Object.fromEntries(MODULES.map((m) => [m, true])) as Record<ModuleKey, boolean>;
  mods.registration = type === "university";
  mods.competencies = type === "vocational";
  for (const m of OPTIONAL_MODULES) mods[m] = false;
  return mods;
}

/** Modules that only make sense when another module is on. */
export const MODULE_REQUIRES: Partial<Record<ModuleKey, ModuleKey[]>> = {
  assignments: ["gradebook", "academics"],
  progression: ["gradebook", "academics"],
  gradebook: ["academics", "students"],
  registration: ["academics", "students"],
  competencies: ["academics", "students"],
  admissions: ["students"],
  leave: ["employees"],
  staffAttendance: ["employees"],
  contracts: ["employees"],
  payroll: ["contracts", "employees"],
  fees: ["students"],
  transport: ["students"],
  dormitories: ["students"],
  offlineAttendance: ["attendance"],
};

export const SETUP_STEPS = ["details", "structure", "calendar", "classes", "people", "checklist"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
