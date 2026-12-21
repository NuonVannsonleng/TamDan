// Vocational competency records (spec section 8). Each course (module) or program (trade) has
// a framework of competencies. A trainer records "competent" / "not yet competent" with evidence;
// every judgement is a new row (nothing is updated or deleted) and the latest one is current.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { assertModule, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { isIsoDate } from "@/lib/dates";
import { audit } from "./audit";

const uuid = z.string().uuid();
const isoDate = z.string().refine(isIsoDate, "v.date");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v.normalize("NFC") : null));

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

export type Outcome = "competent" | "not_yet_competent";

export interface CompetencyRow {
  id: string;
  course_id: string | null;
  course_name: string | null;
  program_id: string | null;
  program_name: string | null;
  code: string | null;
  title: string;
  description: string | null;
  sort: number;
  archived_at: Date | null;
}

const COMPETENCY_SELECT = `
  select k.id, k.course_id, co.name as course_name, k.program_id, pr.name as program_name, k.code, k.title, k.description, k.sort, k.archived_at
    from competencies k left join courses co on co.id = k.course_id left join programs pr on pr.id = k.program_id`;

// ───────────── Framework ─────────────

function assertFrameworkManager(ctx: WorkspaceCtx) {
  assertModule(ctx, "competencies");
  if (!can(ctx, "academics.manage")) throw forbidden();
}

/** The framework for one course or program (or all, for managers). */
export async function listFramework(ctx: WorkspaceCtx, f: { courseId?: string; programId?: string; includeArchived?: boolean } = {}): Promise<CompetencyRow[]> {
  assertModule(ctx, "competencies");
  if (!can(ctx, "academics.manage") && !can(ctx, "grades.view")) throw forbidden();
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.courseId) {
    params.push(f.courseId);
    where.push(`k.course_id = $${params.length}`);
  }
  if (f.programId) {
    params.push(f.programId);
    where.push(`k.program_id = $${params.length}`);
  }
  if (!f.includeArchived) where.push("k.archived_at is null");
  return ctxTx(ctx, (tx) =>
    many<CompetencyRow>(tx, `${COMPETENCY_SELECT} where ${where.join(" and ") || "true"} order by pr.name nulls last, co.name nulls last, k.sort, k.code nulls last, k.title`, params),
  );
}

const competencySchema = z
  .object({
    courseId: z.union([z.literal(""), uuid]).optional().nullable().transform((v) => v || null),
    programId: z.union([z.literal(""), uuid]).optional().nullable().transform((v) => v || null),
    code: optText(30),
    title: z.string().trim().min(1, "v.required").max(200).transform((v) => v.normalize("NFC")),
    description: optText(2000),
    sort: z.union([z.literal(""), z.coerce.number().int().min(0).max(9999)]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  })
  .refine((d) => !!d.courseId !== !!d.programId, { path: ["courseId"], message: "competencies.v.courseOrProgram" });

export async function createCompetency(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertFrameworkManager(ctx);
  const d = parse(competencySchema, input);
  return ctxTx(ctx, async (tx) => {
    if (d.courseId && !(await one(tx, "select 1 from courses where id=$1 and archived_at is null", [d.courseId]))) throw notFound();
    if (d.programId && !(await one(tx, "select 1 from programs where id=$1 and archived_at is null", [d.programId]))) throw notFound();
    const sort =
      d.sort ??
      (await one<{ n: number }>(tx, "select coalesce(max(sort), 0)::int + 10 as n from competencies where course_id is not distinct from $1 and program_id is not distinct from $2", [
        d.courseId,
        d.programId,
      ]))!.n;
    const r = await one<{ id: string }>(
      tx,
      "insert into competencies (institution_id, course_id, program_id, code, title, description, sort) values ($1,$2,$3,$4,$5,$6,$7) returning id",
      [ctx.institution.id, d.courseId, d.programId, d.code, d.title, d.description, sort],
    );
    await audit(tx, ctx.institution.id, "competency.created", "competency", r!.id, { courseId: d.courseId, programId: d.programId });
    return r!;
  });
}

export async function updateCompetency(ctx: WorkspaceCtx, id: string, input: unknown) {
  assertFrameworkManager(ctx);
  if (!uuid.safeParse(id).success) throw notFound();
  const d = parse(
    z.object({
      code: optText(30),
      title: z.string().trim().min(1, "v.required").max(200).transform((v) => v.normalize("NFC")),
      description: optText(2000),
      sort: z.coerce.number().int().min(0).max(9999).optional(),
    }),
    input,
  );
  await ctxTx(ctx, async (tx) => {
    const r = await one(tx, "update competencies set code=$2, title=$3, description=$4, sort=coalesce($5, sort) where id=$1 returning id", [id, d.code, d.title, d.description, d.sort ?? null]);
    if (!r) throw notFound();
    await audit(tx, ctx.institution.id, "competency.updated", "competency", id, {});
  });
}

/** Archive (or restore) a competency. Recorded judgements are kept. */
export async function setCompetencyArchived(ctx: WorkspaceCtx, id: string, archived: boolean) {
  assertFrameworkManager(ctx);
  if (!uuid.safeParse(id).success) throw notFound();
  await ctxTx(ctx, async (tx) => {
    const r = await one(tx, `update competencies set archived_at = ${archived ? "coalesce(archived_at, now())" : "null"} where id=$1 returning id`, [id]);
    if (!r) throw notFound();
    await audit(tx, ctx.institution.id, archived ? "competency.archived" : "competency.restored", "competency", id, {});
  });
}

// ───────────── Section access ─────────────

interface SectionInfo {
  id: string;
  name: string;
  campus_id: string;
  course_id: string | null;
  course_name: string | null;
  program_id: string | null;
  program_name: string | null;
  archived_at: Date | null;
}

async function sectionInfo(tx: Queryable, sectionId: string): Promise<SectionInfo | null> {
  return one<SectionInfo>(
    tx,
    `select s.id, s.name, s.campus_id, s.course_id, co.name as course_name, s.program_id, pr.name as program_name, s.archived_at
       from sections s left join courses co on co.id = s.course_id left join programs pr on pr.id = s.program_id where s.id = $1`,
    [sectionId],
  );
}

/** view: trainer of the section or grades.view in campus scope. record: trainer, or grades.view + academics.manage in scope. */
function sectionRights(ctx: WorkspaceCtx, s: SectionInfo): { view: boolean; record: boolean } {
  const trainer = can(ctx, "grades.enter") && ctx.teachingSectionIds.includes(s.id);
  const viewer = can(ctx, "grades.view") && inCampusScope(ctx, "grades.view", s.campus_id);
  const manager = viewer && can(ctx, "academics.manage") && inCampusScope(ctx, "academics.manage", s.campus_id);
  return { view: trainer || viewer, record: trainer || manager };
}

const sectionCompetencies = (tx: Queryable, s: { course_id: string | null; program_id: string | null }) =>
  many<CompetencyRow>(
    tx,
    `${COMPETENCY_SELECT} where k.archived_at is null and ((k.course_id is not null and k.course_id = $1) or (k.program_id is not null and k.program_id = $2))
      order by (k.program_id is not null), k.sort, k.code nulls last, k.title`,
    [s.course_id, s.program_id],
  );

export interface CurrentOutcome {
  competency_id: string;
  person_id: string;
  outcome: Outcome;
  assessed_on: string;
  evidence: string | null;
  assessed_by_name: string | null;
}

/** Latest judgement per learner and competency. */
const latestSql = `
  select distinct on (ca.person_id, ca.competency_id) ca.competency_id, ca.person_id, ca.outcome, ca.assessed_on, ca.evidence, u.display_name as assessed_by_name
    from competency_assessments ca left join users u on u.id = ca.assessed_by
   where ca.person_id = any($1::uuid[]) and ca.competency_id = any($2::uuid[])
   order by ca.person_id, ca.competency_id, ca.created_at desc, ca.id desc`;

export interface SectionGrid {
  section: { id: string; name: string; course_name: string | null; program_name: string | null };
  canRecord: boolean;
  competencies: CompetencyRow[];
  learners: { person_id: string; display_name: string; student_number: string; competent: number }[];
  outcomes: CurrentOutcome[];
}

/** Learners (currently enrolled) × competencies with the current outcome. */
export async function sectionGrid(ctx: WorkspaceCtx, sectionId: string): Promise<SectionGrid> {
  assertModule(ctx, "competencies");
  if (!uuid.safeParse(sectionId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const s = await sectionInfo(tx, sectionId);
    if (!s) throw notFound();
    const rights = sectionRights(ctx, s);
    if (!rights.view) throw notFound();
    const competencies = await sectionCompetencies(tx, s);
    const learners = await many<{ person_id: string; display_name: string; student_number: string }>(
      tx,
      `select distinct e.person_id, p.display_name, sp.student_number from enrollments e join people p on p.id = e.person_id
         join student_profiles sp on sp.person_id = e.person_id
        where e.section_id = $1 and e.start_date <= $2 and (e.end_date is null or e.end_date >= $2) order by p.display_name`,
      [sectionId, ctx.today],
    );
    const outcomes = learners.length && competencies.length ? await many<CurrentOutcome>(tx, latestSql, [learners.map((l) => l.person_id), competencies.map((c) => c.id)]) : [];
    return {
      section: { id: s.id, name: s.name, course_name: s.course_name, program_name: s.program_name },
      canRecord: rights.record && !s.archived_at,
      competencies,
      learners: learners.map((l) => ({ ...l, competent: outcomes.filter((o) => o.person_id === l.person_id && o.outcome === "competent").length })),
      outcomes,
    };
  });
}

const recordSchema = z.object({
  sectionId: uuid,
  personId: uuid,
  competencyId: uuid,
  outcome: z.enum(["competent", "not_yet_competent"], { message: "v.required" }),
  evidence: optText(2000),
  assessedOn: isoDate,
});

/** Record a judgement. A correction is simply a newer judgement; earlier rows stay as history. */
export async function recordOutcome(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertModule(ctx, "competencies");
  const d = parse(recordSchema, input);
  if (d.assessedOn > ctx.today) throw invalid({ assessedOn: "competencies.v.notFuture" });
  return ctxTx(ctx, async (tx) => {
    const s = await sectionInfo(tx, d.sectionId);
    if (!s) throw notFound();
    const rights = sectionRights(ctx, s);
    if (!rights.view) throw notFound();
    if (!rights.record) throw forbidden();
    if (s.archived_at) throw conflict("competencies.error.sectionArchived");
    const k = await one<{ id: string }>(
      tx,
      "select id from competencies where id=$1 and archived_at is null and ((course_id is not null and course_id = $2) or (program_id is not null and program_id = $3))",
      [d.competencyId, s.course_id, s.program_id],
    );
    if (!k) throw invalid({ competencyId: "competencies.v.notInSection" });
    const enrolled = await one(
      tx,
      "select 1 from enrollments where person_id=$1 and section_id=$2 and start_date <= $3 and (end_date is null or end_date >= $3)",
      [d.personId, d.sectionId, d.assessedOn],
    );
    if (!enrolled) throw invalid({ personId: "competencies.v.notEnrolled" });
    const r = await one<{ id: string }>(
      tx,
      `insert into competency_assessments (institution_id, competency_id, person_id, section_id, outcome, evidence, assessed_on, assessed_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [ctx.institution.id, d.competencyId, d.personId, d.sectionId, d.outcome, d.evidence, d.assessedOn, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "competency.assessed", "competency", d.competencyId, { personId: d.personId, sectionId: d.sectionId, outcome: d.outcome });
    return r!;
  });
}

export interface JudgementRow {
  id: string;
  competency_id: string;
  outcome: Outcome;
  evidence: string | null;
  assessed_on: string;
  assessed_by_name: string | null;
  created_at: Date;
  section_name: string | null;
}

export interface LearnerProgress {
  person: { person_id: string; display_name: string; student_number: string };
  groups: {
    section_id: string;
    section_name: string;
    course_name: string | null;
    program_name: string | null;
    active: boolean;
    competencies: (CompetencyRow & { current: JudgementRow | null; history: JudgementRow[] })[];
    competent: number;
    total: number;
  }[];
}

type LearnerAccess = "self" | "guardian" | "staff" | "trainer";

async function learnerAccess(ctx: WorkspaceCtx, tx: Queryable, personId: string): Promise<LearnerAccess | null> {
  const sp = await one<{ campus_id: string }>(tx, "select campus_id from student_profiles where person_id=$1", [personId]);
  if (!sp) return null;
  if (can(ctx, "grades.view") && inCampusScope(ctx, "grades.view", sp.campus_id)) return "staff";
  if (ctx.isStudent && ctx.personId === personId) return "self";
  if (ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewResults)) return "guardian";
  if (can(ctx, "grades.enter") && ctx.teachingSectionIds.length) {
    const taught = await one(tx, "select 1 from enrollments where person_id=$1 and section_id = any($2::uuid[])", [personId, ctx.teachingSectionIds]);
    if (taught) return "trainer";
  }
  return null;
}

/** x of y competent per section, with the full judgement history. Learner, guardian (results allowed), staff in scope or the learner's trainer. */
export async function learnerProgress(ctx: WorkspaceCtx, personId: string): Promise<LearnerProgress> {
  assertModule(ctx, "competencies");
  if (!uuid.safeParse(personId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const access = await learnerAccess(ctx, tx, personId);
    if (!access) throw notFound();
    const person = (await one<LearnerProgress["person"]>(
      tx,
      "select sp.person_id, p.display_name, sp.student_number from student_profiles sp join people p on p.id = sp.person_id where sp.person_id=$1",
      [personId],
    ))!;
    const sections = await many<SectionInfo & { active: boolean }>(
      tx,
      `select distinct on (s.id) s.id, s.name, s.campus_id, s.course_id, co.name as course_name, s.program_id, pr.name as program_name, s.archived_at,
              (e.end_date is null or e.end_date >= $2) as active
         from enrollments e join sections s on s.id = e.section_id left join courses co on co.id = s.course_id left join programs pr on pr.id = s.program_id
        where e.person_id = $1 ${access === "trainer" ? "and s.id = any($3::uuid[])" : ""}
        order by s.id, (e.end_date is null) desc, e.start_date desc`,
      access === "trainer" ? [personId, ctx.today, ctx.teachingSectionIds] : [personId, ctx.today],
    );
    const groups: LearnerProgress["groups"] = [];
    for (const s of sections) {
      const comps = await sectionCompetencies(tx, s);
      if (!comps.length) continue;
      const history = await many<JudgementRow>(
        tx,
        `select ca.id, ca.competency_id, ca.outcome, ca.evidence, ca.assessed_on, u.display_name as assessed_by_name, ca.created_at, s.name as section_name
           from competency_assessments ca left join users u on u.id = ca.assessed_by left join sections s on s.id = ca.section_id
          where ca.person_id = $1 and ca.competency_id = any($2::uuid[]) order by ca.created_at desc, ca.id desc`,
        [personId, comps.map((c) => c.id)],
      );
      const competencies = comps.map((c) => {
        const h = history.filter((r) => r.competency_id === c.id);
        return { ...c, current: h[0] ?? null, history: h };
      });
      groups.push({
        section_id: s.id,
        section_name: s.name,
        course_name: s.course_name,
        program_name: s.program_name,
        active: s.active,
        competencies,
        competent: competencies.filter((c) => c.current?.outcome === "competent").length,
        total: competencies.length,
      });
    }
    groups.sort((a, b) => Number(b.active) - Number(a.active) || a.section_name.localeCompare(b.section_name));
    return { person, groups };
  });
}

export interface CompetencySectionRow {
  id: string;
  name: string;
  campus_name: string;
  course_name: string | null;
  program_name: string | null;
  learners: number;
  competencies: number;
}

/** Sections with a competency framework the caller may open: own (trainer) or in grades.view scope (staff). */
export async function competencySections(ctx: WorkspaceCtx): Promise<CompetencySectionRow[]> {
  assertModule(ctx, "competencies");
  const staffScope = can(ctx, "grades.view") ? campusScope(ctx, "grades.view") : undefined;
  if (staffScope === undefined && !(can(ctx, "grades.enter") && ctx.teachingSectionIds.length)) return [];
  return ctxTx(ctx, (tx) =>
    many<CompetencySectionRow>(
      tx,
      `select s.id, s.name, c.name as campus_name, co.name as course_name, pr.name as program_name,
              (select count(distinct e.person_id)::int from enrollments e where e.section_id = s.id and e.start_date <= $1 and (e.end_date is null or e.end_date >= $1)) as learners,
              (select count(*)::int from competencies k where k.archived_at is null and ((k.course_id is not null and k.course_id = s.course_id) or (k.program_id is not null and k.program_id = s.program_id))) as competencies
         from sections s join campuses c on c.id = s.campus_id left join courses co on co.id = s.course_id left join programs pr on pr.id = s.program_id
        where s.archived_at is null
          and (s.id = any($2::uuid[]) or ($3::boolean and ($4::uuid[] is null or s.campus_id = any($4::uuid[]))))
          and exists (select 1 from competencies k where k.archived_at is null and ((k.course_id is not null and k.course_id = s.course_id) or (k.program_id is not null and k.program_id = s.program_id)))
        order by s.name`,
      [ctx.today, can(ctx, "grades.enter") ? ctx.teachingSectionIds : [], staffScope !== undefined, staffScope ?? null],
    ),
  );
}

/** Learners whose progress this guardian may view (results allowed). */
export async function guardianLearners(ctx: WorkspaceCtx): Promise<{ person_id: string; display_name: string }[]> {
  assertModule(ctx, "competencies");
  const ids = ctx.guardianOf.filter((g) => g.canViewResults).map((g) => g.studentPersonId);
  if (!ids.length) return [];
  return ctxTx(ctx, (tx) => many(tx, "select id as person_id, display_name from people where id = any($1::uuid[]) order by display_name", [ids]));
}
