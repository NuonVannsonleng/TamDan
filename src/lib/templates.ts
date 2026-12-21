// Institution templates (spec section 3). Labels are display-only: renaming "Grade" to "Level"
// never changes the underlying relationships (programs, sections, enrollments).

export const INSTITUTION_TYPES = ["school", "university", "vocational", "language", "custom"] as const;
export type InstitutionType = (typeof INSTITUTION_TYPES)[number];

export const LABEL_KEYS = ["year", "term", "program", "course", "section", "homeroom", "student", "educator", "session"] as const;
export type LabelKey = (typeof LABEL_KEYS)[number];

export const MODULES = ["students", "employees", "academics", "attendance", "announcements", "reports"] as const;
export type ModuleKey = (typeof MODULES)[number];

export type SectionKind = "homeroom" | "section" | "cohort" | "group";
export type PeriodKind = "year" | "term" | "semester" | "intake";

export interface Template {
  /** i18n keys of default labels; the institution may override each with its own text. */
  labels: Record<LabelKey, string>;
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

export function defaultModules(): Record<ModuleKey, boolean> {
  return Object.fromEntries(MODULES.map((m) => [m, true])) as Record<ModuleKey, boolean>;
}

export const SETUP_STEPS = ["details", "structure", "calendar", "classes", "people", "checklist"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
