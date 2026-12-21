// Printable class lists and attendance summaries, plus permission-checked CSV exports.
// Access is checked at the time of export; sensitive columns are excluded unless requested
// and permitted; spreadsheet formulas are neutralised (see lib/csv).
import { many, one } from "../db";
import { forbidden, invalid, notFound } from "../errors";
import { can, assertCan, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { toCsv } from "@/lib/csv";
import { computeRate, formatRate, type Mark } from "./attendance";
import { rosterOn } from "./students";
import { audit } from "./audit";
import { isIsoDate } from "@/lib/dates";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Report filters arrive from query strings: reject anything malformed before it reaches SQL or a file name. */
function checkDate(field: string, v: string | undefined) {
  if (v !== undefined && !isIsoDate(v)) throw invalid({ [field]: "v.date" });
}
function checkId(field: string, v: string | undefined) {
  if (v !== undefined && !UUID.test(v)) throw invalid({ [field]: "v.invalid" });
}

export interface AttendanceReportFilters {
  from: string;
  to: string;
  campusId?: string;
  sectionId?: string;
}

export function validateAttendanceFilters(f: AttendanceReportFilters) {
  checkDate("from", f.from);
  checkDate("to", f.to);
  if (f.from > f.to) throw invalid({ to: "v.dateOrder" });
  checkId("campusId", f.campusId);
  checkId("sectionId", f.sectionId);
}

export interface ReportMeta {
  institution: string;
  generatedAt: string; // ISO with offset label
  timezone: string;
  filters: Record<string, string>;
}

function meta(ctx: WorkspaceCtx, filters: Record<string, string>): ReportMeta {
  const now = new Date();
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.institution.timezone, dateStyle: "short", timeStyle: "medium", hourCycle: "h23" }).format(now);
  return { institution: ctx.institution.name, generatedAt: `${local} (${ctx.institution.timezone})`, timezone: ctx.institution.timezone, filters };
}

export const CLASS_LIST_COLUMNS = ["student_number", "display_name", "local_name", "latin_name", "status"] as const;
export const SENSITIVE_COLUMNS = ["birth_date", "phone", "email", "emergency_contact_name", "emergency_contact_phone"] as const;

/** Class list for one section on a date. Teachers may list their own sections (non-sensitive only). */
export async function classList(ctx: WorkspaceCtx, sectionId: string, opts: { date?: string; includeSensitive?: boolean } = {}) {
  const date = opts.date ?? ctx.today;
  checkId("sectionId", sectionId);
  checkDate("date", date);
  return ctxTx(ctx, async (tx) => {
    const s = await one<{ id: string; name: string; campus_id: string; campus_name: string; course_name: string | null; period_name: string | null }>(
      tx,
      `select s.id, s.name, s.campus_id, c.name as campus_name, co.name as course_name, ap.name as period_name
         from sections s join campuses c on c.id=s.campus_id left join courses co on co.id=s.course_id left join academic_periods ap on ap.id=s.period_id where s.id=$1`,
      [sectionId],
    );
    if (!s) throw notFound();
    const staff = can(ctx, "students.view") && inCampusScope(ctx, "students.view", s.campus_id);
    const teacher = ctx.teachingSectionIds.includes(sectionId);
    if (!staff && !teacher) throw notFound();
    const sensitive = !!opts.includeSensitive && staff && inCampusScope(ctx, "students.sensitive", s.campus_id);
    const roster = await rosterOn(tx, sectionId, date);
    const ids = roster.map((r) => r.person_id);
    const details = await many<Record<string, string | null> & { person_id: string }>(
      tx,
      `select p.id as person_id, sp.student_number, p.display_name, p.local_name, p.latin_name, sp.status,
              p.birth_date, p.phone, p.email, sp.emergency_contact_name, sp.emergency_contact_phone
         from people p join student_profiles sp on sp.person_id=p.id where p.id = any($1::uuid[]) order by p.display_name`,
      [ids],
    );
    const columns: string[] = [...CLASS_LIST_COLUMNS, ...(sensitive ? SENSITIVE_COLUMNS : [])];
    const rows = details.map((d) => columns.map((c) => d[c] ?? ""));
    return { section: s, date, columns, rows, meta: meta(ctx, { section: s.name, date, sensitive: sensitive ? "yes" : "no" }) };
  });
}

export async function classListCsv(ctx: WorkspaceCtx, sectionId: string, opts: { date?: string; includeSensitive?: boolean } = {}) {
  assertCan(ctx, "reports.export");
  const r = await classList(ctx, sectionId, opts);
  // Checked at the time of export, against the class's campus.
  if (!inCampusScope(ctx, "reports.export", r.section.campus_id)) throw forbidden();
  await audit(null, ctx.institution.id, "export.class_list", "section", sectionId, { rows: r.rows.length, sensitive: r.columns.length > CLASS_LIST_COLUMNS.length }, ctx.user.id);
  const head = metaLines(r.meta);
  return { filename: `class-list-${slugName(r.section.name)}-${r.date}.csv`, csv: head + toCsv(r.columns, r.rows).replace(/^\uFEFF/, "") };
}

export interface AttendanceReportRow {
  section_id: string;
  section_name: string;
  kind: string;
  campus_name: string;
  registers: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  attended: number;
  eligible: number;
  rate: string;
}

export async function attendanceReport(ctx: WorkspaceCtx, f: AttendanceReportFilters) {
  assertCan(ctx, "reports.view");
  if (!can(ctx, "attendance.view")) throw forbidden();
  validateAttendanceFilters(f);
  const scope = campusScope(ctx, "attendance.view");
  return ctxTx(ctx, async (tx) => {
    const raw = await many<{ section_id: string; section_name: string; kind: string; campus_name: string; status: Mark; register_id: string }>(
      tx,
      `select s.id as section_id, s.name as section_name, s.kind, c.name as campus_name, ae.status, ar.id as register_id
         from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id and ar.status='submitted'
         join class_sessions cs on cs.id=ar.session_id and cs.status='scheduled'
         join sections s on s.id=cs.section_id join campuses c on c.id=s.campus_id
        where cs.date between $1 and $2 and ($3::uuid[] is null or s.campus_id = any($3)) and ($4::uuid is null or s.campus_id=$4) and ($5::uuid is null or s.id=$5)`,
      [f.from, f.to, scope, f.campusId ?? null, f.sectionId ?? null],
    );
    const bySection = new Map<string, typeof raw>();
    for (const r of raw) bySection.set(r.section_id, [...(bySection.get(r.section_id) ?? []), r]);
    const rows: AttendanceReportRow[] = [...bySection.values()]
      .map((list) => {
        const sum = computeRate(list.map((x) => x.status));
        return {
          section_id: list[0].section_id,
          section_name: list[0].section_name,
          kind: list[0].kind,
          campus_name: list[0].campus_name,
          registers: new Set(list.map((x) => x.register_id)).size,
          present: sum.present,
          late: sum.late,
          absent: sum.absent,
          excused: sum.excused,
          attended: sum.attended,
          eligible: sum.eligible,
          rate: formatRate(sum),
        };
      })
      .sort((a, b) => a.campus_name.localeCompare(b.campus_name) || a.section_name.localeCompare(b.section_name));
    const rate = (list: typeof raw) => computeRate(list.map((x) => x.status), new Set(list.map((x) => x.register_id)).size);
    const total = rate(raw);
    // Daily (homeroom) registers and course-session registers are also totalled separately.
    const totals = { daily: rate(raw.filter((x) => x.kind === "homeroom")), sessions: rate(raw.filter((x) => x.kind !== "homeroom")) };
    const campusName = f.campusId ? (await one<{ name: string }>(tx, "select name from campuses where id=$1", [f.campusId]))?.name ?? "" : "all";
    const sectionName = f.sectionId ? (await one<{ name: string }>(tx, "select name from sections where id=$1", [f.sectionId]))?.name ?? "" : null;
    return { rows, total, totals, meta: meta(ctx, { from: f.from, to: f.to, campus: campusName, ...(sectionName !== null ? { section: sectionName } : {}) }) };
  });
}

export async function attendanceReportCsv(ctx: WorkspaceCtx, f: AttendanceReportFilters) {
  assertCan(ctx, "reports.export");
  const r = await attendanceReport(ctx, f);
  await audit(null, ctx.institution.id, "export.attendance", null, null, { from: f.from, to: f.to, rows: r.rows.length }, ctx.user.id);
  const cols = ["campus_name", "section_name", "kind", "registers", "present", "late", "absent", "excused", "attended", "eligible", "rate"] as const;
  return {
    filename: `attendance-${f.from}-to-${f.to}.csv`,
    csv: metaLines(r.meta) + toCsv([...cols], r.rows.map((row) => cols.map((c) => row[c]))).replace(/^\uFEFF/, ""),
  };
}

function metaLines(m: ReportMeta): string {
  const lines = [
    ["institution", m.institution],
    ["generated_at", m.generatedAt],
    ["time_zone", m.timezone],
    ...Object.entries(m.filters).map(([k, v]) => [`filter_${k}`, v]),
  ];
  return toCsv(["report", "value"], lines) + "\r\n";
}

const slugName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
