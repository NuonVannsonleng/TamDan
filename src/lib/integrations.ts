// Integrations vocabulary shared by services, screens and tests (no server imports).

/** What an API key may read. The same names are the resources under /api/v1/. */
export const API_SCOPES = ["students", "employees", "classes", "enrollments", "attendance"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** Event types an endpoint can choose, grouped for the form. */
export const WEBHOOK_EVENT_GROUPS = {
  people: ["student.created", "student.updated", "student.status_changed", "employee.created", "employee.updated", "employee.offboarded"],
  classes: ["class.created", "class.updated", "class.archived", "enrollment.created", "enrollment.transferred", "enrollment.ended", "promotion.applied"],
  attendance: ["attendance.submitted", "attendance.corrected"],
  results: ["results.published", "report_card.published"],
  admissions: ["application.submitted", "application.status_changed"],
  fees: ["invoice.issued", "invoice.batch_issued", "invoice.adjusted", "invoice.voided", "payment.recorded", "payment.reversed"],
} as const;
export const WEBHOOK_EVENT_TYPES: readonly string[] = Object.values(WEBHOOK_EVENT_GROUPS).flat();
/** Sent only when the owner presses "Send a test event". Not something to subscribe to. */
export const WEBHOOK_TEST_EVENT = "test.ping";

/**
 * Audit action → event type and fields. "@" is the record the action was about; any other source is
 * the name of an audit detail; a list of names is added up. Nothing else from the audit entry is used.
 */
type Source = string | readonly string[];
const ACTIONS: Record<string, { type: string; data: Record<string, Source> }> = {
  "student.created": { type: "student.created", data: { student_id: "@" } },
  "student.updated": { type: "student.updated", data: { student_id: "@" } },
  "student.status_active": { type: "student.status_changed", data: { student_id: "@" } },
  "student.status_withdrawn": { type: "student.status_changed", data: { student_id: "@" } },
  "student.status_graduated": { type: "student.status_changed", data: { student_id: "@" } },
  "student.status_archived": { type: "student.status_changed", data: { student_id: "@" } },
  "employee.created": { type: "employee.created", data: { employee_id: "@" } },
  "employee.updated": { type: "employee.updated", data: { employee_id: "@" } },
  "employee.offboarded": { type: "employee.offboarded", data: { employee_id: "@" } },

  "section.created": { type: "class.created", data: { class_id: "@" } },
  "section.updated": { type: "class.updated", data: { class_id: "@" } },
  "section.archived": { type: "class.archived", data: { class_id: "@" } },
  "enrollment.created": { type: "enrollment.created", data: { student_id: "@", class_id: "sectionId" } },
  "enrollment.transferred": { type: "enrollment.transferred", data: { student_id: "@", from_class_id: "from", class_id: "to" } },
  "enrollment.ended": { type: "enrollment.ended", data: { student_id: "@", enrollment_id: "enrollmentId" } },
  "registration.added": { type: "enrollment.created", data: { class_id: "@", enrollment_id: "enrollmentId" } },
  "registration.override_add": { type: "enrollment.created", data: { student_id: "personId", class_id: "@", enrollment_id: "enrollmentId" } },
  "registration.dropped": { type: "enrollment.ended", data: { class_id: "@", enrollment_id: "enrollmentId" } },
  "registration.override_drop": { type: "enrollment.ended", data: { student_id: "personId", class_id: "@", enrollment_id: "enrollmentId" } },
  "promotion.applied": { type: "promotion.applied", data: { promotion_id: "@", class_id: "fromSectionId", students: ["promoted", "repeated", "graduated", "withdrawn"] } },

  "attendance.submitted": { type: "attendance.submitted", data: { session_id: "@", records: ["present", "late", "absent", "excused"] } },
  "attendance.corrected": { type: "attendance.corrected", data: { session_id: "@", attendance_id: "entryId" } },

  "gradebook.published": { type: "results.published", data: { assessment_id: "@" } },
  "report_card.published": { type: "report_card.published", data: { report_card_id: "@", student_id: "personId" } },

  "application.submitted": { type: "application.submitted", data: { application_id: "@", cycle_id: "cycleId" } },
  "application.status_changed": { type: "application.status_changed", data: { application_id: "@", cycle_id: "cycleId" } },
  "application.withdrawn": { type: "application.status_changed", data: { application_id: "@", cycle_id: "cycleId" } },
  "application.enrolled": { type: "application.status_changed", data: { application_id: "@", cycle_id: "cycleId", student_id: "personId" } },

  "invoice.issued": { type: "invoice.issued", data: { invoice_id: "@", student_id: "personId" } },
  "invoice.batch_issued": { type: "invoice.batch_issued", data: { fee_plan_id: "@", invoices: "issued" } },
  "invoice.adjusted": { type: "invoice.adjusted", data: { invoice_id: "@" } },
  "invoice.voided": { type: "invoice.voided", data: { invoice_id: "@" } },
  "payment.recorded": { type: "payment.recorded", data: { payment_id: "@", invoice_ids: "invoiceIds" } },
  "payment.reversed": { type: "payment.reversed", data: { payment_id: "@" } },
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export type EventData = Record<string, string | string[] | number>;

/** The event for an audit entry, or null. Whatever the entry holds, only ids and counts get through. */
export function webhookEventFor(action: string, targetId: string | null, details: Record<string, unknown>): { type: string; data: EventData } | null {
  const m = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!m) return null;
  const data: EventData = {};
  for (const [field, source] of Object.entries(m.data)) {
    const v = source === "@" ? targetId : typeof source === "string" ? details[source] : source.reduce((n, k) => n + (isCount(details[k]) ? details[k] : 0), 0);
    if (isId(v) || isCount(v) || (Array.isArray(v) && v.every(isId))) data[field] = v;
  }
  return { type: m.type, data };
}

/** The JSON body a receiver gets. Also shown to the owner, so both always match. */
export function webhookPayload(e: { id: string; type: string; created_at: Date | string; institution_id: string; data: EventData }) {
  return { id: e.id, type: e.type, created_at: new Date(e.created_at).toISOString(), institution_id: e.institution_id, data: e.data };
}
