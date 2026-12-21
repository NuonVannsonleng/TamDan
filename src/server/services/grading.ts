// Grading schemes (phase 2, spec section 8). Each institution configures its own scales; TamDan
// never assumes a country's grading scale. A section uses its own scheme, otherwise the
// institution default; with no scheme at all, results show percentages only and passing is
// "not set". The optional example scale is clearly labelled as an example to edit.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { bandProblems, type Band } from "@/lib/grading";
import { audit } from "./audit";

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

export interface SchemeBand extends Band {
  id?: string;
}

export interface Scheme {
  id: string;
  name: string;
  passPercent: number;
  isDefault: boolean;
  archivedAt: Date | null;
  bands: SchemeBand[];
  sectionCount: number;
}

interface SchemeRow {
  id: string;
  name: string;
  pass_percent: string | number;
  is_default: boolean;
  archived_at: Date | null;
  section_count?: number;
}
interface BandRow {
  id: string;
  scheme_id: string;
  label: string;
  min_percent: string | number;
  grade_points: string | number | null;
  is_passing: boolean;
}

const toBand = (b: BandRow): SchemeBand => ({
  id: b.id,
  label: b.label,
  minPercent: Number(b.min_percent),
  gradePoints: b.grade_points === null ? null : Number(b.grade_points),
  isPassing: b.is_passing,
});

async function loadSchemes(tx: Queryable, ids: string[] | null, includeArchived: boolean): Promise<Scheme[]> {
  const rows = await many<SchemeRow>(
    tx,
    `select g.id, g.name, g.pass_percent, g.is_default, g.archived_at,
            (select count(*)::int from sections s where s.grading_scheme_id=g.id and s.archived_at is null) as section_count
       from grading_schemes g
      where ($1::uuid[] is null or g.id = any($1)) and ($2 or g.archived_at is null)
      order by g.archived_at nulls first, g.is_default desc, g.name`,
    [ids, includeArchived],
  );
  if (!rows.length) return [];
  const bands = await many<BandRow>(
    tx,
    "select id, scheme_id, label, min_percent, grade_points, is_passing from grade_bands where scheme_id = any($1::uuid[]) order by min_percent desc",
    [rows.map((r) => r.id)],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    passPercent: Number(r.pass_percent),
    isDefault: r.is_default,
    archivedAt: r.archived_at,
    sectionCount: r.section_count ?? 0,
    bands: bands.filter((b) => b.scheme_id === r.id).map(toBand),
  }));
}

/** The scheme that applies to a section: its own (if not archived), else the default, else null. */
export async function schemeForSection(tx: Queryable, sectionId: string): Promise<Scheme | null> {
  const r = await one<{ id: string }>(
    tx,
    `select coalesce(
        (select g.id from sections s join grading_schemes g on g.id=s.grading_scheme_id and g.archived_at is null where s.id=$1),
        (select g.id from grading_schemes g where g.is_default and g.archived_at is null limit 1)) as id`,
    [sectionId],
  );
  if (!r?.id) return null;
  return (await loadSchemes(tx, [r.id], true))[0] ?? null;
}

/** Schemes for many sections at once (section id → scheme or null). */
export async function schemesForSections(tx: Queryable, sectionIds: string[]): Promise<Map<string, Scheme | null>> {
  const out = new Map<string, Scheme | null>();
  if (!sectionIds.length) return out;
  const rows = await many<{ id: string; scheme_id: string | null }>(
    tx,
    `select s.id, coalesce(g.id, (select d.id from grading_schemes d where d.is_default and d.archived_at is null limit 1)) as scheme_id
       from sections s left join grading_schemes g on g.id=s.grading_scheme_id and g.archived_at is null
      where s.id = any($1::uuid[])`,
    [sectionIds],
  );
  const ids = [...new Set(rows.map((r) => r.scheme_id).filter((x): x is string => !!x))];
  const schemes = new Map((await loadSchemes(tx, ids, true)).map((s) => [s.id, s]));
  for (const r of rows) out.set(r.id, r.scheme_id ? (schemes.get(r.scheme_id) ?? null) : null);
  return out;
}

// ───────────── Management ─────────────

export async function listSchemes(ctx: WorkspaceCtx, opts: { includeArchived?: boolean } = {}): Promise<Scheme[]> {
  assertModule(ctx, "gradebook");
  assertCan(ctx, "grading.manage");
  return ctxTx(ctx, (tx) => loadSchemes(tx, null, !!opts.includeArchived));
}

/** Active schemes, for choosing a section's scheme (academics managers too). */
export async function schemeChoices(ctx: WorkspaceCtx): Promise<{ id: string; name: string; isDefault: boolean }[]> {
  assertModule(ctx, "gradebook");
  if (!can(ctx, "grading.manage") && !can(ctx, "academics.manage")) throw forbidden();
  return ctxTx(ctx, async (tx) => (await loadSchemes(tx, null, false)).map((s) => ({ id: s.id, name: s.name, isDefault: s.isDefault })));
}

export async function getScheme(ctx: WorkspaceCtx, schemeId: string): Promise<Scheme> {
  assertModule(ctx, "gradebook");
  assertCan(ctx, "grading.manage");
  if (!z.string().uuid().safeParse(schemeId).success) throw notFound();
  const s = (await ctxTx(ctx, (tx) => loadSchemes(tx, [schemeId], true)))[0];
  if (!s) throw notFound();
  return s;
}

/** A number in a range, from a number or a non-empty numeric string ("" is "required", never 0). */
const num = (min: number, max: number) =>
  z
    .union([z.number(), z.string().trim().min(1, "v.required")])
    .transform((v) => (typeof v === "number" ? v : Number(v.replace(",", "."))))
    .refine((n) => Number.isFinite(n) && n >= min && n <= max, "v.invalid");
const bandSchema = z.object({
  label: z.string().trim().min(1, "grading.bandLabelRequired").max(40),
  minPercent: num(0, 100),
  gradePoints: z
    .union([z.literal(""), z.null(), num(0, 99)])
    .optional()
    .transform((v) => (v === "" || v === null || v === undefined ? null : Number(v))),
  isPassing: z.boolean(),
});
const schemeSchema = z.object({
  name: z.string().trim().min(1, "v.required").max(100),
  passPercent: num(0, 100),
  isDefault: z.boolean().optional().default(false),
  bands: z.array(bandSchema).max(30),
});
export type SchemeInput = z.input<typeof schemeSchema>;

function checkBands(bands: Band[]) {
  const problems = bandProblems(bands);
  if (problems.length) throw invalid({ bands: problems[0] }, problems[0]);
}

async function writeBands(tx: Queryable, ctx: WorkspaceCtx, schemeId: string, bands: Band[]) {
  await tx.query("delete from grade_bands where scheme_id=$1", [schemeId]);
  for (const b of bands)
    await tx.query("insert into grade_bands (institution_id, scheme_id, label, min_percent, grade_points, is_passing) values ($1,$2,$3,$4,$5,$6)", [
      ctx.institution.id,
      schemeId,
      b.label.trim(),
      b.minPercent,
      b.gradePoints,
      b.isPassing,
    ]);
}

async function makeDefault(tx: Queryable, schemeId: string) {
  await tx.query("update grading_schemes set is_default=false where is_default and id<>$1", [schemeId]);
  await tx.query("update grading_schemes set is_default=true where id=$1", [schemeId]);
}

export async function createScheme(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertModule(ctx, "gradebook");
  assertCan(ctx, "grading.manage");
  const d = parse(schemeSchema, input);
  checkBands(d.bands);
  return ctxTx(ctx, async (tx) => {
    const hasDefault = !!(await one(tx, "select 1 from grading_schemes where is_default and archived_at is null"));
    const s = (await one<{ id: string }>(tx, "insert into grading_schemes (institution_id, name, pass_percent, is_default, created_by) values ($1,$2,$3,false,$4) returning id", [
      ctx.institution.id,
      d.name,
      d.passPercent,
      ctx.user.id,
    ]))!;
    await writeBands(tx, ctx, s.id, d.bands);
    // Exactly one default among active schemes: the first scheme becomes the default.
    if (d.isDefault || !hasDefault) await makeDefault(tx, s.id);
    await audit(tx, ctx.institution.id, "grading.scheme_created", "grading_scheme", s.id, { bands: d.bands.length, passPercent: d.passPercent });
    return s;
  });
}

export async function updateScheme(ctx: WorkspaceCtx, schemeId: string, input: unknown) {
  assertModule(ctx, "gradebook");
  assertCan(ctx, "grading.manage");
  const d = parse(schemeSchema, input);
  checkBands(d.bands);
  await ctxTx(ctx, async (tx) => {
    const s = await one<{ archived_at: Date | null }>(tx, "select archived_at from grading_schemes where id=$1 for update", [schemeId]);
    if (!s) throw notFound();
    if (s.archived_at) throw conflict("gradebook.error.schemeArchived");
    await tx.query("update grading_schemes set name=$2, pass_percent=$3 where id=$1", [schemeId, d.name, d.passPercent]);
    await writeBands(tx, ctx, schemeId, d.bands);
    if (d.isDefault) await makeDefault(tx, schemeId);
    await audit(tx, ctx.institution.id, "grading.scheme_updated", "grading_scheme", schemeId, { bands: d.bands.length, passPercent: d.passPercent });
  });
}

export async function setDefaultScheme(ctx: WorkspaceCtx, schemeId: string) {
  assertModule(ctx, "gradebook");
  assertCan(ctx, "grading.manage");
  await ctxTx(ctx, async (tx) => {
    const s = await one<{ archived_at: Date | null }>(tx, "select archived_at from grading_schemes where id=$1", [schemeId]);
    if (!s) throw notFound();
    if (s.archived_at) throw conflict("gradebook.error.schemeArchived");
    await makeDefault(tx, schemeId);
    await audit(tx, ctx.institution.id, "grading.scheme_default", "grading_scheme", schemeId, {});
  });
}

/**
 * Archive a scheme. The default can only be archived when it is the last active scheme (choose
 * another default first). Sections that used it fall back to the default.
 */
export async function archiveScheme(ctx: WorkspaceCtx, schemeId: string) {
  assertModule(ctx, "gradebook");
  assertCan(ctx, "grading.manage");
  await ctxTx(ctx, async (tx) => {
    const s = await one<{ is_default: boolean; archived_at: Date | null }>(tx, "select is_default, archived_at from grading_schemes where id=$1 for update", [schemeId]);
    if (!s) throw notFound();
    if (s.archived_at) return;
    if (s.is_default) {
      const others = await one<{ n: number }>(tx, "select count(*)::int as n from grading_schemes where archived_at is null and id<>$1", [schemeId]);
      if ((others?.n ?? 0) > 0) throw conflict("gradebook.error.archiveDefault");
    }
    await tx.query("update grading_schemes set archived_at=now(), is_default=false where id=$1", [schemeId]);
    await audit(tx, ctx.institution.id, "grading.scheme_archived", "grading_scheme", schemeId, {});
  });
}

/** Use a scheme for a section (null = the institution default). */
export async function assignSchemeToSection(ctx: WorkspaceCtx, input: unknown) {
  assertModule(ctx, "gradebook");
  const d = parse(
    z.object({
      sectionId: z.string().uuid(),
      schemeId: z
        .union([z.string().uuid(), z.literal(""), z.null()])
        .optional()
        .transform((v) => v || null),
    }),
    input,
  );
  await ctxTx(ctx, async (tx) => {
    const sec = await one<{ campus_id: string }>(tx, "select campus_id from sections where id=$1", [d.sectionId]);
    if (!sec) throw notFound();
    const allowed =
      (can(ctx, "academics.manage") && inCampusScope(ctx, "academics.manage", sec.campus_id)) ||
      (can(ctx, "grading.manage") && inCampusScope(ctx, "grading.manage", sec.campus_id));
    if (!allowed) throw forbidden();
    if (d.schemeId) {
      const s = await one<{ archived_at: Date | null }>(tx, "select archived_at from grading_schemes where id=$1", [d.schemeId]);
      if (!s || s.archived_at) throw invalid({ schemeId: "v.invalid" });
    }
    await tx.query("update sections set grading_scheme_id=$2 where id=$1", [d.sectionId, d.schemeId]);
    await audit(tx, ctx.institution.id, "grading.section_scheme", "section", d.sectionId, { schemeId: d.schemeId });
  });
}

// ───────────── Example scale ─────────────

/**
 * An EXAMPLE scale for directors to load and edit. It is not any country's official scale; the
 * name passed in should say so (the page uses the "gradebook.schemes.exampleName" message).
 */
export const EXAMPLE_BANDS: Band[] = [
  { label: "A", minPercent: 85, gradePoints: 4, isPassing: true },
  { label: "B", minPercent: 70, gradePoints: 3, isPassing: true },
  { label: "C", minPercent: 55, gradePoints: 2, isPassing: true },
  { label: "D", minPercent: 50, gradePoints: 1, isPassing: true },
  { label: "F", minPercent: 0, gradePoints: 0, isPassing: false },
];
export const EXAMPLE_PASS_PERCENT = 50;

export async function loadExampleScheme(ctx: WorkspaceCtx, name: string): Promise<{ id: string }> {
  return createScheme(ctx, { name, passPercent: EXAMPLE_PASS_PERCENT, bands: EXAMPLE_BANDS });
}
