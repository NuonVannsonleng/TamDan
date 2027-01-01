// Where a school's records about one person are, and what erasing does to each. One list for both the
// download and the erasure, so nothing can be in one and forgotten in the other. tests/personal-data.test.ts
// fails when a new table points to a person and isn't listed here.
//
// In every condition: $1 = the person, $2 = their account or null, $3 = the institution. "t" is the table.

export interface Rule {
  table: string;
  where: string;
  /** Rows are deleted. */
  erase?: true;
  /** Free text that can say something about the person: emptied. */
  clear?: string[];
  /** The same where a text is required: replaced by a dash. */
  dash?: string[];
  /** The same where every value must differ. */
  replace?: Record<string, string>;
  /** Not part of the download: technical, or not about this person. */
  skip?: true;
  /** More columns for the download. */
  show?: Record<string, string>;
}

const PERSON = "t.person_id=$1";
const USER = "t.user_id=$2";
const MEMBERSHIP = "t.membership_id in (select id from memberships where person_id=$1 and institution_id=$3)";
const child = (key: string, parent: string) => `t.${key} in (select id from ${parent} where person_id=$1 and institution_id=$3)`;
const SESSION = (what: string) => `(select ${what} from attendance_registers r join class_sessions cs on cs.id=r.session_id join sections s on s.id=cs.section_id where r.id=t.register_id)`;
const HELP = "(t.requester_person_id=$1 or t.about_person_id=$1 or t.requester_user_id=$2)";
const HELP_IDS = `(select t.id from help_requests t where t.institution_id=$3 and ${HELP})`;
const CONFIDENTIAL = "(select x.confidential from help_topics x where x.id=t.topic_id)";

/** A rule that only names a table keeps its rows: they have no name of their own. In this order: rows that point to others come first. */
export const RULES: Rule[] = [
  // Access and messages
  { table: "calendar_feeds", where: MEMBERSHIP, erase: true, skip: true },
  { table: "role_grants", where: MEMBERSHIP, erase: true },
  { table: "memberships", where: PERSON, erase: true },
  { table: "invitations", where: "(t.person_id=$1 or t.accepted_by=$2)", erase: true },
  { table: "contact_verifications", where: USER, erase: true, skip: true },
  { table: "telegram_links", where: USER, erase: true, skip: true },
  { table: "contact_consent_events", where: USER, erase: true },
  { table: "contact_preferences", where: USER, erase: true },
  { table: "announcement_hearts", where: USER, erase: true, show: { announcement: "(select title from announcements a where a.id=t.announcement_id)" } },
  { table: "inbox_items", where: USER, erase: true, show: { message: "(select title from announcements a where a.id=t.announcement_id and a.kind='announcement')" } },
  { table: "message_attempts", where: "t.delivery_id in (select id from message_deliveries where user_id=$2 and institution_id=$3)", erase: true, skip: true },
  { table: "message_deliveries", where: USER, erase: true, show: { subject: "(select subject from message_batches b where b.id=t.batch_id)" } },
  // Written to TamDan, not to the school: the school's copy must not show it.
  { table: "feedback", where: USER, erase: true, skip: true },
  // Families
  { table: "guardian_links", where: "(t.student_person_id=$1 or t.guardian_person_id=$1)", erase: true, show: { guardian: "(select display_name from people p where p.id=t.guardian_person_id)", learner: "(select display_name from people p where p.id=t.student_person_id)" } },
  // Admission: names, contacts and a personal statement
  { table: "application_events", where: "t.application_id in (select id from applications where student_person_id=$1)", erase: true },
  { table: "applications", where: "t.student_person_id=$1", erase: true },
  // Learning
  { table: "program_enrollments", where: PERSON },
  { table: "enrollments", where: PERSON, clear: ["end_reason"] },
  { table: "registration_events", where: PERSON, clear: ["reason"] },
  { table: "absence_notices", where: PERSON, erase: true },
  { table: "attendance_corrections", where: child("entry_id", "attendance_entries"), dash: ["reason"] },
  { table: "attendance_entries", where: PERSON, clear: ["note"], show: { date: SESSION("cs.date"), class: SESSION("s.name") } },
  { table: "result_amendments", where: child("result_id", "assessment_results"), dash: ["reason"] },
  { table: "assessment_results", where: PERSON, clear: ["comment"] },
  { table: "submission_files", where: child("submission_id", "submissions"), erase: true },
  { table: "submissions", where: PERSON, clear: ["body"] },
  { table: "course_results", where: PERSON, clear: ["note"] },
  { table: "report_cards", where: PERSON, erase: true },
  { table: "promotion_decisions", where: PERSON, clear: ["note"] },
  { table: "competency_assessments", where: PERSON, clear: ["evidence"] },
  // Work
  { table: "teaching_assignments", where: PERSON, clear: ["ended_reason"] },
  { table: "employee_campuses", where: PERSON },
  { table: "employee_hr_records", where: PERSON, erase: true },
  { table: "employment_contracts", where: PERSON, clear: ["terms", "end_reason"], replace: { reference: "'ERASED-' || t.id" } },
  { table: "employee_pay_components", where: PERSON },
  { table: "payroll_lines", where: PERSON },
  { table: "leave_allowances", where: PERSON, clear: ["note"] },
  { table: "leave_request_events", where: child("request_id", "leave_requests"), clear: ["note"] },
  { table: "leave_request_days", where: PERSON },
  { table: "leave_requests", where: PERSON, clear: ["reason", "decision_note"] },
  { table: "cover_assignments", where: "(t.absent_person_id=$1 or t.cover_person_id=$1)", clear: ["note", "cancel_reason"] },
  { table: "staff_attendance_changes", where: child("entry_id", "staff_attendance"), dash: ["reason"] },
  { table: "staff_attendance", where: PERSON, clear: ["note"] },
  // Money: issued documents stay as they were issued
  { table: "scholarship_awards", where: PERSON, clear: ["end_reason"], dash: ["reason"] },
  { table: "invoices", where: PERSON },
  { table: "payments", where: PERSON },
  { table: "payment_allocations", where: PERSON },
  { table: "online_payments", where: PERSON },
  { table: "certificates", where: PERSON },
  // Campus services
  { table: "library_loan_events", where: child("loan_id", "library_loans"), clear: ["note"] },
  { table: "library_loans", where: PERSON, show: { title: "(select x.title from library_copies c join library_titles x on x.id=c.title_id where c.id=t.copy_id)" } },
  { table: "library_holds", where: PERSON },
  { table: "inventory_movements", where: PERSON, clear: ["reason"] },
  { table: "inventory_asset_assignments", where: PERSON, clear: ["return_note"] },
  { table: "transport_routes", where: "(t.driver_person_id=$1 or t.assistant_person_id=$1)" },
  { table: "transport_riders", where: PERSON, clear: ["end_reason"] },
  { table: "transport_trip_riders", where: PERSON },
  { table: "dormitory_stays", where: PERSON, clear: ["close_reason"] },
  { table: "event_registrations", where: PERSON },
  // Help. A confidential request is never mentioned in a download, not even that there is one.
  { table: "help_topic_agents", where: PERSON, erase: true },
  { table: "help_messages", where: `(t.request_id in ${HELP_IDS} or t.author_user_id=$2)`, dash: ["body"], skip: true },
  { table: "help_request_events", where: `t.request_id in ${HELP_IDS}`, skip: true },
  { table: "help_requests", where: HELP, dash: ["subject"] },
];
/** Extra condition for the download only. */
export const DOWNLOAD_ONLY: Record<string, string> = { help_requests: `not ${CONFIDENTIAL}`, help_topic_agents: `not ${CONFIDENTIAL}` };

/** Other references to a person that need no rule: they are about somebody else's record. */
export const NOT_ABOUT_THEM = ["employee_profiles.supervisor_person_id", "help_requests.assigned_person_id"];
/** Handled by name in personal-data.ts. */
export const PROFILES = ["people", "student_profiles", "employee_profiles"];
