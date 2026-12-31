// Spreadsheet import with preview. Nothing is written until the user confirms the exact rows.
// Conflicting IDs are rejected, similar names are flagged for human review (never merged), and
// committing the same job again returns the original result instead of creating duplicates.
import Papa from "papaparse";
import { z } from "zod";
import { many, one } from "../db";
import { AppError, conflict, invalid, notFound } from "../errors";
import { assertCan, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { isIsoDate } from "@/lib/dates";
import { normalizeName, toCsv } from "@/lib/csv";
import { audit } from "./audit";
import { insertStudent, nfc, placesLeft } from "./students";
import { insertEmployee, EMPLOYMENT_TYPES } from "./employees";

export type ImportKind = "students" | "employees";

export const IMPORT_FIELDS: Record<ImportKind, { key: string; required: boolean; aliases: string[] }[]> = {
  students: [
    { key: "studentNumber", required: true, aliases: ["student id", "id", "student number", "លេខសម្គាល់"] },
    { key: "displayName", required: true, aliases: ["name", "full name", "display name", "ឈ្មោះ"] },
    { key: "localName", required: false, aliases: ["local name", "khmer name", "ឈ្មោះខ្មែរ"] },
    { key: "latinName", required: false, aliases: ["latin name", "english name"] },
    { key: "email", required: false, aliases: ["email", "e-mail"] },
    { key: "phone", required: false, aliases: ["phone", "mobile", "telephone"] },
    { key: "birthDate", required: false, aliases: ["birth date", "date of birth", "dob"] },
    { key: "campus", required: false, aliases: ["campus"] },
    { key: "enrollmentDate", required: false, aliases: ["enrollment date", "start date"] },
    { key: "section", required: false, aliases: ["class", "section", "homeroom", "group", "cohort"] },
    { key: "emergencyContactName", required: false, aliases: ["emergency contact", "emergency contact name", "guardian name"] },
    { key: "emergencyContactPhone", required: false, aliases: ["emergency phone", "emergency contact phone", "guardian phone"] },
  ],
  employees: [
    { key: "employeeNumber", required: true, aliases: ["employee id", "id", "staff id", "employee number", "staff number"] },
    { key: "displayName", required: true, aliases: ["name", "full name", "display name", "ឈ្មោះ"] },
    { key: "localName", required: false, aliases: ["local name", "khmer name"] },
    { key: "email", required: false, aliases: ["email", "e-mail"] },
    { key: "phone", required: false, aliases: ["phone", "mobile"] },
    { key: "jobTitle", required: true, aliases: ["job title", "title", "position", "role"] },
    { key: "isEducator", required: false, aliases: ["educator", "teaches", "is teacher"] },
    { key: "department", required: false, aliases: ["department"] },
    { key: "employmentType", required: false, aliases: ["employment type", "type"] },
    { key: "startDate", required: false, aliases: ["start date"] },
    { key: "campus", required: false, aliases: ["campus"] },
  ],
};

export function csvTemplate(kind: ImportKind): string {
  const headers = IMPORT_FIELDS[kind].map((f) => f.key);
  const sample =
    kind === "students"
      ? [
          ["S-1001", "Sokha Chan", "ចាន់ សុខា", "Sokha Chan", "", "", "2014-03-02", "", "", "Grade 7A", "Dara Chan", "+855 12 000 000"],
          ["S-1002", "Vanna Lim", "លឹម វណ្ណា", "", "", "", "", "", "", "Grade 7A", "", ""],
        ]
      : [
          ["E-101", "Sophea Keo", "កែវ សុភា", "sophea@example.test", "", "Teacher", "yes", "Mathematics", "full_time", "", ""],
          ["E-102", "Bora Heng", "", "", "", "Driver", "no", "Transport", "part_time", "", ""],
        ];
  return toCsv(headers, sample);
}

/** "Student_Number", "student-number" and "studentNumber" all mean the same column. */
const headerKey = (s: string) => s.normalize("NFC").toLowerCase().replace(/[\s_.-]+/g, "");

export function guessMapping(kind: ImportKind, headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const f of IMPORT_FIELDS[kind]) {
    const names = [f.key, ...f.aliases].map(headerKey);
    const h = headers.find((x) => names.includes(headerKey(x)));
    if (h) map[f.key] = h;
  }
  return map;
}

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const clean = text.replace(/^\uFEFF/, "");
  const r = Papa.parse<Record<string, string>>(clean, { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim() });
  return { headers: (r.meta.fields ?? []).filter(Boolean), rows: r.data };
}

export interface PreviewRow {
  row: number; // 1-based data row number (header excluded)
  values: Record<string, string>;
  status: "valid" | "review" | "error";
  messages: { key: string; vars?: Record<string, string | number> }[];
}

export interface ImportJob {
  id: string;
  kind: ImportKind;
  status: "previewed" | "committed" | "discarded";
  rows: PreviewRow[];
  results: {
    created?: number;
    skipped?: { row: number; reason: string }[];
    /** Learners who were added but not put into the class named in the file. */
    unplaced?: { row: number; reason: string; section: string }[];
    committedRows?: number[];
  };
  created_at: Date;
  committed_at: Date | null;
}

const MAX_ROWS = 5000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function permFor(kind: ImportKind) {
  return kind === "students" ? ("students.import" as const) : ("employees.import" as const);
}

/** First step of the wizard: read the file's columns and suggest a mapping. Saves nothing. */
export async function inspectImport(ctx: WorkspaceCtx, kind: ImportKind, csvText: string) {
  assertCan(ctx, permFor(kind));
  if (csvText.length > 2_000_000) throw invalid({ file: "people.import.tooLarge" });
  const { headers, rows } = parseCsv(csvText);
  if (!headers.length || !rows.length) throw invalid({ file: "people.import.empty" });
  if (rows.length > MAX_ROWS) throw invalid({ file: "people.import.tooMany" });
  return { headers, mapping: guessMapping(kind, headers), rowCount: rows.length, sample: rows.slice(0, 3) };
}

interface ClassChoice {
  id: string;
  name: string;
  campus_id: string;
  starts: string | null;
  ends: string | null;
  capacity: number | null;
}
const CLASSES = `select s.id, s.name, s.campus_id, coalesce(s.start_date, ap.start_date) as starts, coalesce(s.end_date, ap.end_date) as ends, s.capacity
  from sections s left join academic_periods ap on ap.id=s.period_id where s.archived_at is null`;

/**
 * The class a name in the file means. Names repeat (every year has its "Grade 7A"), so classes the
 * importer may use come first, then the learner's campus, then classes that haven't ended, then the newest.
 */
function pickClass(ctx: WorkspaceCtx, classes: ClassChoice[], name: string, campusId: string, onDate: string): ClassChoice | "unknown" | "notAllowed" {
  const named = classes.filter((c) => c.name.toLowerCase() === name.toLowerCase());
  if (!named.length) return "unknown";
  const allowed = named.filter((c) => inCampusScope(ctx, "students.import", c.campus_id));
  if (!allowed.length) return "notAllowed";
  const rank = (c: ClassChoice) => (c.campus_id === campusId ? 2 : 0) + (!c.ends || c.ends >= onDate ? 1 : 0);
  return allowed.sort((a, b) => rank(b) - rank(a) || (b.starts ?? "").localeCompare(a.starts ?? "") || a.id.localeCompare(b.id))[0];
}

/** Parse, map and validate. Saves a preview job; writes no people. */
export async function previewImport(ctx: WorkspaceCtx, kind: ImportKind, csvText: string, mappingInput?: Record<string, string>): Promise<ImportJob> {
  assertCan(ctx, permFor(kind));
  if (csvText.length > 2_000_000) throw invalid({ file: "people.import.tooLarge" });
  const { headers, rows } = parseCsv(csvText);
  if (!rows.length) throw invalid({ file: "people.import.empty" });
  if (rows.length > MAX_ROWS) throw invalid({ file: "people.import.tooMany" });
  const mapping = mappingInput && Object.keys(mappingInput).length ? mappingInput : guessMapping(kind, headers);
  for (const f of IMPORT_FIELDS[kind]) if (f.required && !mapping[f.key]) throw invalid({ [`map.${f.key}`]: "people.import.mapRequired" });

  return ctxTx(ctx, async (tx) => {
    const campuses = await many<{ id: string; name: string; is_default: boolean }>(tx, "select id, name, is_default from campuses where archived_at is null");
    const sections = kind === "students" ? await many<ClassChoice>(tx, CLASSES) : [];
    const taken = new Map<string, number>();
    if (kind === "students")
      for (const r of await many<{ id: string; n: number }>(tx, "select section_id as id, count(*)::int as n from enrollments where end_date is null or end_date >= $1 group by section_id", [ctx.today]))
        taken.set(r.id, r.n);
    const idCol = kind === "students" ? "student_number" : "employee_number";
    const table = kind === "students" ? "student_profiles" : "employee_profiles";
    const existing = await many<{ num: string; name: string; local: string | null }>(
      tx,
      `select t.${idCol} as num, p.display_name as name, p.local_name as local from ${table} t join people p on p.id=t.person_id`,
    );
    const existingIds = new Map(existing.map((e) => [e.num.toLowerCase(), e]));
    const existingNames = new Map<string, string>();
    for (const e of existing) {
      existingNames.set(normalizeName(e.name), e.num);
      if (e.local) existingNames.set(normalizeName(e.local), e.num);
    }
    const seenIds = new Map<string, number>();
    const seenNames = new Map<string, number>();
    const idKey = kind === "students" ? "studentNumber" : "employeeNumber";

    const out: PreviewRow[] = rows.map((raw, i) => {
      const v: Record<string, string> = {};
      for (const f of IMPORT_FIELDS[kind]) v[f.key] = mapping[f.key] ? nfc(String(raw[mapping[f.key]] ?? "")) : "";
      const msgs: PreviewRow["messages"] = [];
      let status = "valid" as PreviewRow["status"];
      const err = (key: string, vars?: Record<string, string | number>) => {
        msgs.push({ key, vars });
        status = "error";
      };
      for (const f of IMPORT_FIELDS[kind]) if (f.required && !v[f.key]) err("people.import.missing", { field: f.key });
      const id = v[idKey];
      if (id) {
        const prev = seenIds.get(id.toLowerCase());
        if (prev) err("people.import.duplicateInFile", { row: prev });
        else seenIds.set(id.toLowerCase(), i + 1);
        if (existingIds.has(id.toLowerCase())) err("people.import.idExists", { id });
      }
      if (v.email && !EMAIL.test(v.email)) err("people.import.badEmail");
      for (const dk of ["birthDate", "enrollmentDate", "startDate"]) if (v[dk] && !isIsoDate(v[dk])) err("people.import.badDate", { field: dk });
      if (v.campus && !campuses.some((c) => c.name.toLowerCase() === v.campus.toLowerCase())) err("people.import.unknownCampus", { campus: v.campus });
      if (kind === "employees" && v.employmentType && !(EMPLOYMENT_TYPES as readonly string[]).includes(v.employmentType)) err("people.import.badEmploymentType");
      const campusId = v.campus ? campuses.find((c) => c.name.toLowerCase() === v.campus.toLowerCase())?.id : campuses.find((c) => c.is_default)?.id;
      if (campusId && !inCampusScope(ctx, permFor(kind), campusId)) err("people.import.campusNotAllowed");
      const section = kind === "students" && v.section && campusId ? pickClass(ctx, sections, v.section, campusId, v.enrollmentDate || ctx.today) : null;
      if (section === "unknown") err("people.import.unknownSection", { section: v.section });
      if (section === "notAllowed") err("people.import.classNotAllowed", { section: v.section });
      if (status !== "error") {
        // Similar names: flag for review, never merge.
        for (const nm of [v.displayName, v.localName]) {
          if (!nm) continue;
          const n = normalizeName(nm);
          const ex = existingNames.get(n);
          if (ex && ex.toLowerCase() !== id.toLowerCase()) {
            msgs.push({ key: "people.import.similarExisting", vars: { id: ex } });
            status = "review";
          }
          const fr = seenNames.get(n);
          if (fr && fr !== i + 1) {
            msgs.push({ key: "people.import.similarInFile", vars: { row: fr } });
            status = "review";
          }
        }
        if (section && typeof section === "object") {
          const n = (taken.get(section.id) ?? 0) + 1;
          taken.set(section.id, n);
          if (section.capacity !== null && n > section.capacity) {
            msgs.push({ key: "people.import.classFull", vars: { section: section.name, capacity: section.capacity } });
            status = "review";
          }
        }
      }
      for (const nm of [v.displayName, v.localName]) if (nm && !seenNames.has(normalizeName(nm))) seenNames.set(normalizeName(nm), i + 1);
      return { row: i + 1, values: v, status, messages: msgs };
    });
    const job = await one<{ id: string; created_at: Date }>(
      tx,
      "insert into import_jobs (institution_id, kind, mapping, rows, created_by) values ($1,$2,$3,$4,$5) returning id, created_at",
      [ctx.institution.id, kind, JSON.stringify(mapping), JSON.stringify(out), ctx.user.id],
    );
    return { id: job!.id, kind, status: "previewed", rows: out, results: {}, created_at: job!.created_at, committed_at: null };
  });
}

export async function getImportJob(ctx: WorkspaceCtx, jobId: string): Promise<ImportJob> {
  const job = await ctxTx(ctx, (tx) => one<ImportJob>(tx, "select id, kind, status, rows, results, created_at, committed_at from import_jobs where id=$1", [jobId]));
  if (!job) throw notFound();
  assertCan(ctx, permFor(job.kind));
  return job;
}

/**
 * Commit exactly the confirmed rows. Error rows are never imported; review rows only when the user
 * selected them explicitly. Committing a job twice returns the first result (safe retry).
 */
export async function commitImport(ctx: WorkspaceCtx, jobId: string, selectedRows: number[]): Promise<ImportJob["results"]> {
  return ctxTx(ctx, async (tx) => {
    const job = await one<ImportJob & { created_by: string }>(tx, "select id, kind, status, rows, results, created_by from import_jobs where id=$1 for update", [jobId]);
    if (!job) throw notFound();
    assertCan(ctx, permFor(job.kind));
    if (job.status === "committed") return job.results;
    if (job.status === "discarded") throw conflict("people.import.discarded");
    const selected = new Set(selectedRows);
    const chosen = job.rows.filter((r) => selected.has(r.row));
    if (chosen.some((r) => r.status === "error")) throw new AppError("validation", "people.import.errorRowSelected");
    if (!chosen.length) throw invalid({ rows: "people.import.noneSelected" });
    const campuses = await many<{ id: string; name: string; is_default: boolean }>(tx, "select id, name, is_default from campuses");
    const defCampus = campuses.find((c) => c.is_default)!.id;
    const campusOf = (n: string) => (n ? campuses.find((c) => c.name.toLowerCase() === n.toLowerCase())?.id : undefined) ?? defCampus;
    const classes = job.kind === "students" ? await many<ClassChoice>(tx, CLASSES) : [];
    const classOf = (v: Record<string, string>) => pickClass(ctx, classes, v.section, campusOf(v.campus), v.enrollmentDate || ctx.today);
    // Two imports, or an import and a transfer, take turns on the same class. Always in the same order.
    const wanted = new Set(job.kind === "students" ? chosen.filter((r) => r.values.section).flatMap((r) => { const c = classOf(r.values); return typeof c === "object" ? [c.id] : []; }) : []);
    if (wanted.size) await tx.query("select id from sections where id = any($1::uuid[]) order by id for update", [[...wanted]]);
    let created = 0;
    const skipped: { row: number; reason: string }[] = [];
    const unplaced: { row: number; reason: string; section: string }[] = [];
    for (const r of chosen) {
      const v = r.values;
      // Re-check the ID inside the transaction: another import may have taken it meanwhile.
      const idCol = job.kind === "students" ? "student_number" : "employee_number";
      const table = job.kind === "students" ? "student_profiles" : "employee_profiles";
      const num = job.kind === "students" ? v.studentNumber : v.employeeNumber;
      if (await one(tx, `select 1 from ${table} where lower(${idCol}) = lower($1)`, [num])) {
        skipped.push({ row: r.row, reason: "people.import.idExists" });
        continue;
      }
      if (!inCampusScope(ctx, permFor(job.kind), campusOf(v.campus))) {
        skipped.push({ row: r.row, reason: "people.import.campusNotAllowed" });
        continue;
      }
      if (job.kind === "students") {
        const personId = await insertStudent(
          tx,
          ctx,
          {
            studentNumber: v.studentNumber,
            displayName: v.displayName,
            localName: v.localName || null,
            latinName: v.latinName || null,
            email: v.email || null,
            phone: v.phone || null,
            birthDate: v.birthDate || null,
            campusId: campusOf(v.campus),
            enrollmentDate: v.enrollmentDate || null,
            emergencyContactName: v.emergencyContactName || null,
            emergencyContactPhone: v.emergencyContactPhone || null,
          },
          `import:${job.id}`,
        );
        if (v.section) {
          const s = classOf(v);
          const on = v.enrollmentDate || ctx.today;
          const left = typeof s === "object" ? (await placesLeft(tx, s.id, on)).left : null;
          if (s === "unknown") unplaced.push({ row: r.row, reason: "people.import.unknownSection", section: v.section });
          else if (s === "notAllowed") unplaced.push({ row: r.row, reason: "people.import.classNotAllowed", section: v.section });
          else if (left !== null && left <= 0) unplaced.push({ row: r.row, reason: "people.import.full", section: s.name });
          else await tx.query("insert into enrollments (institution_id, person_id, section_id, start_date, created_by) values ($1,$2,$3,$4,$5)", [ctx.institution.id, personId, s.id, on, ctx.user.id]);
        }
      } else {
        let departmentId: string | null = null;
        if (v.department) {
          departmentId =
            (await one<{ id: string }>(tx, "select id from departments where lower(name)=lower($1)", [v.department]))?.id ??
            (await one<{ id: string }>(tx, "insert into departments (institution_id, name) values ($1,$2) returning id", [ctx.institution.id, v.department]))!.id;
        }
        await insertEmployee(
          tx,
          ctx,
          {
            employeeNumber: v.employeeNumber,
            displayName: v.displayName,
            localName: v.localName || null,
            latinName: null,
            email: v.email || null,
            phone: v.phone || null,
            jobTitle: v.jobTitle,
            isEducator: /^(y|yes|true|1|បាទ|ចាស)$/i.test(v.isEducator),
            departmentId,
            employmentType: ((EMPLOYMENT_TYPES as readonly string[]).includes(v.employmentType) ? v.employmentType : "full_time") as (typeof EMPLOYMENT_TYPES)[number],
            startDate: v.startDate || null,
            supervisorPersonId: null,
            campusIds: [campusOf(v.campus)],
          },
          `import:${job.id}`,
        );
      }
      created++;
    }
    const results = { created, skipped, unplaced, committedRows: chosen.map((r) => r.row) };
    await tx.query("update import_jobs set status='committed', committed_at=now(), results=$2 where id=$1", [jobId, JSON.stringify(results)]);
    await audit(tx, ctx.institution.id, "import.committed", "import_job", jobId, { kind: job.kind, created, skipped: skipped.length, unplaced: unplaced.length });
    return results;
  });
}

/** Downloadable list of rows that cannot be imported, with reasons. */
export function errorListCsv(job: ImportJob, t: (k: string, v?: Record<string, string | number>) => string): string {
  const fields = IMPORT_FIELDS[job.kind].map((f) => f.key);
  const bad = job.rows.filter((r) => r.status !== "valid");
  return toCsv(
    ["row", "status", "problems", ...fields],
    bad.map((r) => [r.row, r.status, r.messages.map((m) => t(m.key, m.vars)).join("; "), ...fields.map((f) => r.values[f] ?? "")]),
  );
}

export const commitSchema = z.object({ jobId: z.string().uuid(), rows: z.array(z.coerce.number().int().positive()) });
