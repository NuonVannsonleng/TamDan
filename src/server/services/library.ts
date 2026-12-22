// Library: catalogue, lending desk, holds and the borrower's own page (phase 4).
// - "On loan" and "set aside" are always derived from open loans and ready holds, never stored.
// - Every change to a title's copies, loans or holds happens under a lock on the title row, so two
//   desks can't lend, renew or set aside the same thing at once. Lock order: person, then title.
// - A hold's collection time has no background job: settleTitle() applies it whenever the title is
//   read or changed for lending, and passes the copy to the next person waiting.
// - Who borrowed what is shown to that borrower and to library staff in scope. Nobody else.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { addDays, daysBetween } from "@/lib/dates";
import { audit } from "./audit";
import { notifyUsers } from "./messaging-core";
import { findServicePeople, servicePerson, type PersonKind, type ServicePerson } from "./service-people";

export const LIBRARY_PAGE_SIZE = 50;
const P = "library.manage" as const;
const KINDS: PersonKind[] = ["learner", "employee"];
const uuid = z.string().uuid();

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}
const text = (max: number) => z.string("v.required").trim().min(1, "v.required").max(max, "v.invalid").transform((v) => v.normalize("NFC"));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "v.invalid")
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null));
const requestKey = z.string().min(8).max(100);
const likeTerm = (q: string | undefined) => {
  const v = (q ?? "").trim().slice(0, 100).normalize("NFC");
  return v ? `%${v.replace(/[\\%_]/g, "\\$&")}%` : null;
};
const idOrNull = (v: string | undefined | null) => (v && uuid.safeParse(v).success ? v : null);
const pageOf = (n: number | undefined) => (n && Number.isInteger(n) && n > 0 ? Math.min(n, 100_000) : 1);

function assertStaff(ctx: WorkspaceCtx) {
  assertModule(ctx, "library");
  assertCan(ctx, P);
}
export const isBorrower = (ctx: WorkspaceCtx) => ctx.isStudent || ctx.isEmployee;
function assertBorrower(ctx: WorkspaceCtx) {
  assertModule(ctx, "library");
  if (!isBorrower(ctx)) throw forbidden();
}
/** For steps the system takes for a title (the next person in the queue may be from any campus). */
const everyCampus = (ctx: WorkspaceCtx): WorkspaceCtx => ({ ...ctx, scope: new Map([[P, null]]) });

// ───────────── Shared SQL (constants only, never user input) ─────────────

export type CopyState = "available" | "on_loan" | "set_aside" | "lost" | "withdrawn";
const COPY_STATE = `(case when c.status <> 'active' then c.status
  when exists (select 1 from library_loans ol where ol.copy_id=c.id and ol.closed_on is null) then 'on_loan'
  when exists (select 1 from library_holds rh where rh.copy_id=c.id and rh.status='ready') then 'set_aside'
  else 'available' end)`;

/** Name, number and class of the person in `ref`: gives p, sp and ep. In PERSON_COLS and HAS_LEFT, $1 is today. Also used by inventory. */
export const PERSON_JOINS = (ref: string) => `join people p on p.id=${ref} left join student_profiles sp on sp.person_id=${ref} left join employee_profiles ep on ep.person_id=${ref}`;
const AS_LEARNER = (kind?: string) => (kind ? `${kind}='learner'` : "(sp.person_id is not null and (sp.status='active' or ep.person_id is null))");
export const PERSON_COLS = (kind?: string) => `p.display_name, p.local_name,
  case when ${AS_LEARNER(kind)} then sp.student_number else ep.employee_number end as number,
  case when ${AS_LEARNER(kind)} then (select string_agg(distinct s.name, ', ') from enrollments e join sections s on s.id=e.section_id
     where e.person_id=p.id and e.start_date <= $1 and (e.end_date is null or e.end_date >= $1)) else ep.job_title end as detail`;
export const HAS_LEFT = "(coalesce(sp.status,'') <> 'active' and not coalesce(ep.status='active' or ep.end_date >= $1, false))";

// ───────────── Lending rules ─────────────

export interface LibrarySettings {
  learner_loan_days: number;
  learner_max_loans: number;
  staff_loan_days: number;
  staff_max_loans: number;
  max_renewals: number;
  hold_days: number;
}
/** Starting values, shown as "suggested" until the institution saves its own (same as the table's defaults). */
export const SUGGESTED_SETTINGS: LibrarySettings = { learner_loan_days: 14, learner_max_loans: 3, staff_loan_days: 28, staff_max_loans: 10, max_renewals: 1, hold_days: 3 };

async function rules(tx: Queryable): Promise<LibrarySettings & { suggested: boolean }> {
  const s = await one<LibrarySettings>(tx, "select learner_loan_days, learner_max_loans, staff_loan_days, staff_max_loans, max_renewals, hold_days from library_settings");
  return s ? { ...s, suggested: false } : { ...SUGGESTED_SETTINGS, suggested: true };
}
const loanDays = (s: LibrarySettings, kind: PersonKind) => (kind === "learner" ? s.learner_loan_days : s.staff_loan_days);
const maxLoans = (s: LibrarySettings, kind: PersonKind) => (kind === "learner" ? s.learner_max_loans : s.staff_max_loans);

export async function getLibrarySettings(ctx: WorkspaceCtx) {
  assertStaff(ctx);
  return ctxTx(ctx, async (tx) => ({ ...(await rules(tx)), canEdit: campusScope(ctx, P) === null }));
}

const num = (min: number, max: number) => z.preprocess((v) => (v === "" || v === null || v === undefined ? NaN : v), z.coerce.number("v.required").int("v.invalid").min(min, "v.invalid").max(max, "v.invalid"));
const settingsSchema = z.object({
  learner_loan_days: num(1, 365),
  learner_max_loans: num(0, 100),
  staff_loan_days: num(1, 365),
  staff_max_loans: num(0, 100),
  max_renewals: num(0, 20),
  hold_days: num(1, 30),
});

/** Rules apply to every campus, so only someone who manages the whole library may change them. */
export async function saveLibrarySettings(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertStaff(ctx);
  if (campusScope(ctx, P) !== null) throw forbidden("library.error.wholeOnly");
  const d: LibrarySettings = parse(settingsSchema, input);
  await ctxTx(ctx, async (tx) => {
    await tx.query(
      `insert into library_settings (institution_id, learner_loan_days, learner_max_loans, staff_loan_days, staff_max_loans, max_renewals, hold_days, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (institution_id) do update set learner_loan_days=$2, learner_max_loans=$3, staff_loan_days=$4, staff_max_loans=$5, max_renewals=$6, hold_days=$7, updated_by=$8, updated_at=now()`,
      [ctx.institution.id, d.learner_loan_days, d.learner_max_loans, d.staff_loan_days, d.staff_max_loans, d.max_renewals, d.hold_days, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "library.settings_saved", "institution", ctx.institution.id, { ...d });
  });
}

// ───────────── Holds: the queue ─────────────

interface LockedTitle {
  id: string;
  title: string;
  author: string | null;
  archived_at: Date | null;
}
async function lockTitle(tx: Queryable, titleId: string): Promise<LockedTitle> {
  const t = await one<LockedTitle>(tx, "select id, title, author, archived_at from library_titles where id=$1 for update", [titleId]);
  if (!t) throw notFound();
  return t;
}

/** The person as campus services may see them, or null when they are no longer here. */
async function currentPerson(tx: Queryable, ctx: WorkspaceCtx, personId: string): Promise<ServicePerson | null> {
  try {
    return await servicePerson(tx, everyCampus(ctx), P, personId, KINDS);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") return null;
    throw e;
  }
}

/**
 * Bring one title's queue up to date: collection times that have passed expire, and every free copy
 * is set aside for the first person waiting, who is told. The caller holds the lock on the title.
 */
async function settleTitle(tx: Queryable, ctx: WorkspaceCtx, titleId: string): Promise<void> {
  await tx.query("update library_holds set status='expired', closed_at=now() where title_id=$1 and status='ready' and ready_until < $2", [titleId, ctx.today]);
  for (;;) {
    const next = await one<{ id: string; person_id: string }>(tx, "select id, person_id from library_holds where title_id=$1 and status='waiting' order by requested_at, id limit 1", [titleId]);
    if (!next) return;
    const free = await one<{ id: string }>(tx, `select c.id from library_copies c where c.title_id=$1 and ${COPY_STATE}='available' order by lower(c.code) limit 1`, [titleId]);
    if (!free) return;
    const person = await currentPerson(tx, ctx, next.person_id);
    if (!person) {
      // Someone who has left can't collect it: don't make the others wait.
      await tx.query("update library_holds set status='cancelled', closed_at=now() where id=$1", [next.id]);
      continue;
    }
    const until = addDays(ctx.today, (await rules(tx)).hold_days);
    await tx.query("update library_holds set status='ready', copy_id=$2, ready_until=$3 where id=$1", [next.id, free.id, until]);
    if (person.user_id)
      await notifyUsers(tx, ctx, { userIds: [person.user_id], template: "library.notify.ready", params: { date: until }, linkPath: "/library", dedupeKey: `library-ready-${next.id}-${free.id}-${until}` });
  }
}

/** Apply passed collection times everywhere before a list is shown. Titles are locked in id order. */
async function settleExpired(tx: Queryable, ctx: WorkspaceCtx): Promise<void> {
  const due = await many<{ title_id: string }>(tx, "select distinct title_id from library_holds where status='ready' and ready_until < $1 order by title_id", [ctx.today]);
  for (const d of due) {
    await lockTitle(tx, d.title_id);
    await settleTitle(tx, ctx, d.title_id);
  }
}

// ───────────── Catalogue ─────────────

export interface TitleRow {
  id: string;
  title: string;
  author: string | null;
  isbn: string | null;
  publisher: string | null;
  published_year: number | null;
  language: string | null;
  category: string | null;
  description: string | null;
  archived_at: Date | null;
  /** Copies in circulation (not lost or withdrawn), within the campuses shown. */
  copies: number;
  available: number;
  on_loan: number;
  set_aside: number;
  lost: number;
}
export type TitleDetails = Omit<TitleRow, "copies" | "available" | "on_loan" | "set_aside" | "lost">;
export const AVAILABILITY = ["available", "unavailable", "on_loan", "set_aside", "lost"] as const;
export interface TitleFilters {
  q?: string;
  campusId?: string;
  category?: string;
  availability?: string;
  archived?: boolean;
  page?: number;
}
export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}
const TITLE_COLS = "t.id, t.title, t.author, t.isbn, t.publisher, t.published_year, t.language, t.category, t.description, t.archived_at";

/** Titles with counts of copies. `scope` null = every campus. Copy codes are searched for staff only. */
async function titlePage(tx: Queryable, f: TitleFilters, scope: string[] | null, staff: boolean): Promise<Paged<TitleRow>> {
  const page = pageOf(f.page);
  const digits = (f.q ?? "").replace(/[^0-9Xx]/g, "");
  const having =
    {
      available: "available > 0",
      unavailable: "copies > 0 and available = 0",
      on_loan: "on_loan > 0",
      set_aside: "set_aside > 0",
      lost: staff ? "lost > 0" : "true",
    }[f.availability as (typeof AVAILABILITY)[number]] ?? "true";
  const query = (cols: string) => `
    with x as (
      select ${TITLE_COLS}, count(k.id)::int as every_copy,
             count(*) filter (where k.state in ('available','on_loan','set_aside'))::int as copies,
             count(*) filter (where k.state='available')::int as available,
             count(*) filter (where k.state='on_loan')::int as on_loan,
             count(*) filter (where k.state='set_aside')::int as set_aside,
             count(*) filter (where k.state='lost')::int as lost
        from library_titles t
        left join lateral (select c.id, ${COPY_STATE} as state from library_copies c
                            where c.title_id=t.id and ($1::uuid[] is null or c.campus_id = any($1)) and ($2::uuid is null or c.campus_id=$2)) k on true
       where (t.archived_at is not null) = $3::boolean and ($4::text is null or lower(t.category)=lower($4))
         and ($5::text is null or t.title ilike $5 or t.author ilike $5
              or ($6::text <> '' and regexp_replace(coalesce(t.isbn,''), '[^0-9Xx]', '', 'g') ilike '%' || $6 || '%')
              or ($7::boolean and exists (select 1 from library_copies c where c.title_id=t.id and c.code ilike $5 and ($1::uuid[] is null or c.campus_id = any($1)))))
       group by t.id)
    select ${cols} from x where ${having} and ${staff ? "($2::uuid is null or every_copy > 0)" : "copies > 0"}`;
  // Three digits or more: shorter fragments match almost every ISBN.
  const params = [scope, idOrNull(f.campusId), !!f.archived, f.category?.trim() || null, likeTerm(f.q), digits.length >= 3 ? digits : "", staff];
  const n = await one<{ n: number }>(tx, query("count(*)::int as n"), params);
  const rows = await many<TitleRow>(
    tx,
    `${query("id, title, author, isbn, publisher, published_year, language, category, description, archived_at, copies, available, on_loan, set_aside, lost")}
     order by lower(title), id limit ${LIBRARY_PAGE_SIZE} offset ${(page - 1) * LIBRARY_PAGE_SIZE}`,
    params,
  );
  return { rows, total: n!.n, page, pageSize: LIBRARY_PAGE_SIZE };
}
const categories = async (tx: Queryable) =>
  (await many<{ c: string }>(tx, "select min(category) as c from library_titles where archived_at is null and category is not null group by lower(category) order by 1")).map((r) => r.c);

export async function listTitles(ctx: WorkspaceCtx, f: TitleFilters = {}): Promise<Paged<TitleRow> & { categories: string[] }> {
  assertStaff(ctx);
  return ctxTx(ctx, async (tx) => {
    await settleExpired(tx, ctx);
    return { ...(await titlePage(tx, f, campusScope(ctx, P), true)), categories: await categories(tx) };
  });
}

const titleSchema = z.object({
  title: text(300),
  author: optText(200),
  isbn: optText(30).refine((v) => v === null || /^[0-9Xx][0-9Xx \-]*$/.test(v), "library.error.isbn"),
  publisher: optText(200),
  published_year: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.union([z.null(), z.coerce.number().int().min(1000).max(2200)], "v.invalid")),
  language: optText(60),
  category: optText(80),
  description: optText(2000),
});
const titleValues = (d: z.output<typeof titleSchema>) => [d.title, d.author, d.isbn, d.publisher, d.published_year, d.language, d.category, d.description];

/** The form's request key becomes the record id, so pressing twice adds one title. */
export async function createTitle(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  assertStaff(ctx);
  const d = parse(titleSchema.extend({ requestKey: uuid }), input);
  return ctxTx(ctx, async (tx) => {
    const r = await one<{ id: string }>(
      tx,
      `insert into library_titles (id, institution_id, title, author, isbn, publisher, published_year, language, category, description, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (id) do nothing returning id`,
      [d.requestKey, ctx.institution.id, ...titleValues(d), ctx.user.id],
    );
    if (!r) {
      const old = await one<{ title: string; author: string | null }>(tx, "select title, author from library_titles where id=$1", [d.requestKey]);
      if (!old || old.title !== d.title || old.author !== d.author) throw conflict("library.error.requestReused");
      return { id: d.requestKey, replayed: true };
    }
    await audit(tx, ctx.institution.id, "library.title_created", "library_title", r.id, {});
    return { id: r.id, replayed: false };
  });
}

/** A title is shared by all campuses: someone limited to a campus can't change one that others also hold. */
async function assertOwnTitle(tx: Queryable, ctx: WorkspaceCtx, titleId: string) {
  const scope = campusScope(ctx, P);
  if (scope && (await one(tx, "select 1 from library_copies where title_id=$1 and status='active' and not campus_id = any($2::uuid[]) limit 1", [titleId, scope]))) throw forbidden("library.error.sharedTitle");
}

export async function updateTitle(ctx: WorkspaceCtx, titleId: string, input: unknown): Promise<void> {
  assertStaff(ctx);
  if (!uuid.safeParse(titleId).success) throw notFound();
  const d = parse(titleSchema, input);
  await ctxTx(ctx, async (tx) => {
    await lockTitle(tx, titleId);
    await assertOwnTitle(tx, ctx, titleId);
    await tx.query("update library_titles set title=$2, author=$3, isbn=$4, publisher=$5, published_year=$6, language=$7, category=$8, description=$9, updated_at=now() where id=$1", [titleId, ...titleValues(d)]);
    await audit(tx, ctx.institution.id, "library.title_updated", "library_title", titleId, {});
  });
}

export async function setTitleArchived(ctx: WorkspaceCtx, titleId: string, archived: boolean): Promise<void> {
  assertStaff(ctx);
  if (!uuid.safeParse(titleId).success) throw notFound();
  await ctxTx(ctx, async (tx) => {
    const t = await lockTitle(tx, titleId);
    if (!!t.archived_at === archived) return;
    await assertOwnTitle(tx, ctx, titleId);
    if (archived) {
      await settleTitle(tx, ctx, titleId);
      if (await one(tx, "select 1 from library_loans l join library_copies c on c.id=l.copy_id where c.title_id=$1 and l.closed_on is null", [titleId])) throw conflict("library.error.archiveOnLoan");
      if (await one(tx, "select 1 from library_holds where title_id=$1 and status in ('waiting','ready')", [titleId])) throw conflict("library.error.archiveHolds");
    }
    await tx.query(`update library_titles set archived_at=${archived ? "now()" : "null"}, updated_at=now() where id=$1`, [titleId]);
    await audit(tx, ctx.institution.id, archived ? "library.title_archived" : "library.title_restored", "library_title", titleId, {});
  });
}

const code = text(60);
async function assertCampusChoice(tx: Queryable, ctx: WorkspaceCtx, campusId: string) {
  if (!inCampusScope(ctx, P, campusId) || !(await one(tx, "select 1 from campuses where id=$1 and archived_at is null", [campusId]))) throw invalid({ campusId: "library.error.campus" });
}

const copiesSchema = z.object({
  campusId: z.string("v.required").uuid("v.required"),
  /** One code per line. */
  codes: z.string("v.required").max(10_000, "v.invalid"),
  shelf: optText(60),
});

/** Add copies by their codes. Sending the same codes for the same title again changes nothing. */
export async function addCopies(ctx: WorkspaceCtx, titleId: string, input: unknown): Promise<{ added: number }> {
  assertStaff(ctx);
  if (!uuid.safeParse(titleId).success) throw notFound();
  const d = parse(copiesSchema, input);
  const typed = d.codes
    .split(/\r?\n/)
    .map((c) => c.trim().normalize("NFC"))
    .filter(Boolean);
  const codes = [...new Map(typed.map((c) => [c.toLowerCase(), c])).values()];
  if (!codes.length) throw invalid({ codes: "v.required" });
  if (codes.length > 100) throw invalid({ codes: "library.error.tooManyCodes" });
  if (codes.some((c) => c.length > 60)) throw invalid({ codes: "library.error.codeLong" });
  try {
    return await ctxTx(ctx, async (tx) => {
      const t = await lockTitle(tx, titleId);
      if (t.archived_at) throw conflict("library.error.titleArchived");
      await assertCampusChoice(tx, ctx, d.campusId);
      const used = await many<{ title_id: string; campus_id: string }>(tx, "select title_id, campus_id from library_copies where lower(code) in (select lower(x) from unnest($1::text[]) x)", [codes]);
      if (used.length === codes.length && used.every((u) => u.title_id === titleId && u.campus_id === d.campusId)) return { added: 0 };
      if (used.length) throw invalid({ codes: "library.error.codeUsed" });
      await tx.query("insert into library_copies (institution_id, title_id, campus_id, code, shelf) select $1,$2,$3,x,$5 from unnest($4::text[]) x", [ctx.institution.id, titleId, d.campusId, codes, d.shelf]);
      await settleTitle(tx, ctx, titleId);
      await audit(tx, ctx.institution.id, "library.copies_added", "library_title", titleId, { count: codes.length, campusId: d.campusId });
      return { added: codes.length };
    });
  } catch (e) {
    if (isUniqueViolation(e, "library_copies_code_uq")) throw invalid({ codes: "library.error.codeUsed" });
    throw e;
  }
}

interface CopyRow {
  id: string;
  title_id: string;
  campus_id: string;
  campus_name: string;
  code: string;
  shelf: string | null;
  status: "active" | "lost" | "withdrawn";
  state: CopyState;
  note: string | null;
}
const COPY_SELECT = `select c.id, c.title_id, c.campus_id, cm.name as campus_name, c.code, c.shelf, c.status, c.note, ${COPY_STATE} as state from library_copies c join campuses cm on cm.id=c.campus_id`;

/** Find a copy, lock its title, bring the queue up to date, then read the copy again. */
async function lockCopy(tx: Queryable, ctx: WorkspaceCtx, by: { id: string } | { code: string }): Promise<{ copy: CopyRow; title: LockedTitle }> {
  const missing = () => ("code" in by ? notFound("library.error.codeUnknown") : notFound());
  if ("id" in by && !uuid.safeParse(by.id).success) throw missing();
  const c = await one<{ id: string; title_id: string; campus_id: string }>(tx, `select id, title_id, campus_id from library_copies where ${"id" in by ? "id=$1" : "lower(code)=lower($1)"}`, ["id" in by ? by.id : by.code]);
  if (!c || !inCampusScope(ctx, P, c.campus_id)) throw missing();
  const title = await lockTitle(tx, c.title_id);
  await settleTitle(tx, ctx, title.id);
  const copy = await one<CopyRow>(tx, `${COPY_SELECT} where c.id=$1`, [c.id]);
  if (!copy || !inCampusScope(ctx, P, copy.campus_id)) throw missing();
  return { copy, title };
}

const copyEditSchema = z.object({ code, shelf: optText(60), campusId: z.string("v.required").uuid("v.required"), note: optText(300) });

export async function updateCopy(ctx: WorkspaceCtx, copyId: string, input: unknown): Promise<void> {
  assertStaff(ctx);
  const d = parse(copyEditSchema, input);
  try {
    await ctxTx(ctx, async (tx) => {
      const { copy } = await lockCopy(tx, ctx, { id: copyId });
      if (d.campusId !== copy.campus_id) {
        await assertCampusChoice(tx, ctx, d.campusId);
        if (copy.state === "on_loan" || copy.state === "set_aside") throw conflict("library.error.moveBusy");
      }
      await tx.query("update library_copies set code=$2, shelf=$3, campus_id=$4, note=$5 where id=$1", [copy.id, d.code, d.shelf, d.campusId, d.note]);
      await audit(tx, ctx.institution.id, "library.copy_updated", "library_copy", copy.id, { campusId: d.campusId });
    });
  } catch (e) {
    if (isUniqueViolation(e, "library_copies_code_uq")) throw invalid({ code: "library.error.codeUsed" });
    throw e;
  }
}

const addEvent = (tx: Queryable, ctx: WorkspaceCtx, loanId: string, kind: "loaned" | "renewed" | "returned" | "lost" | "found", dueOn: string | null = null) =>
  tx.query("insert into library_loan_events (institution_id, loan_id, kind, due_on, by_user_id) values ($1,$2,$3,$4,$5)", [ctx.institution.id, loanId, kind, dueOn, ctx.user.id]);

/** Mark a copy lost, withdrawn, or (back) in use. A copy on loan is closed from its loan instead. */
export async function setCopyStatus(ctx: WorkspaceCtx, copyId: string, status: string): Promise<void> {
  assertStaff(ctx);
  if (!["active", "lost", "withdrawn"].includes(status)) throw invalid({ status: "v.invalid" });
  await ctxTx(ctx, async (tx) => {
    const { copy, title } = await lockCopy(tx, ctx, { id: copyId });
    if (copy.status === status) return;
    if (copy.state === "on_loan") throw conflict("library.error.statusOnLoan");
    // Set aside for someone: they go back to waiting and keep their place in the queue.
    if (status !== "active") await tx.query("update library_holds set status='waiting', copy_id=null, ready_until=null where copy_id=$1 and status='ready'", [copy.id]);
    await tx.query("update library_copies set status=$2 where id=$1", [copy.id, status]);
    if (copy.status === "lost" && status === "active") {
      const last = await one<{ id: string; outcome: string | null }>(tx, "select id, outcome from library_loans where copy_id=$1 order by created_at desc limit 1", [copy.id]);
      if (last?.outcome === "lost") await addEvent(tx, ctx, last.id, "found");
    }
    await settleTitle(tx, ctx, title.id);
    await audit(tx, ctx.institution.id, "library.copy_status", "library_copy", copy.id, { from: copy.status, to: status });
  });
}

export interface TitleCopy extends CopyRow {
  loan: { id: string; person_id: string; name: string; number: string; due_on: string } | null;
  held_for: { name: string; until: string } | null;
}
export interface QueueRow {
  id: string;
  status: "waiting" | "ready";
  requested_at: Date;
  ready_until: string | null;
  copy_code: string | null;
  /** Null when the person belongs to a campus outside the caller's scope. */
  person: { id: string; name: string; number: string; detail: string | null } | null;
}
export interface HoldRow extends QueueRow {
  title_id: string;
  title: string;
  author: string | null;
  campus_name: string | null;
}

/** Open holds, ready ones first, then in queue order. `where` comes from this file only; $1 today, $2 scope. */
async function holdRows(tx: Queryable, ctx: WorkspaceCtx, where: string, params: unknown[], tail = ""): Promise<HoldRow[]> {
  return many<HoldRow>(
    tx,
    `select h.id, h.status, h.requested_at, h.ready_until, h.title_id, t.title, t.author,
            case when $2::uuid[] is null or c.campus_id = any($2) then c.code end as copy_code, cm.name as campus_name,
            case when $2::uuid[] is null or c.campus_id = any($2) or sp.campus_id = any($2)
                   or exists (select 1 from employee_campuses ec where ec.person_id=h.person_id and ec.campus_id = any($2))
                 then (select json_build_object('id', x.id, 'name', x.display_name, 'number', x.number, 'detail', x.detail) from (select p.id, ${PERSON_COLS()}) x) end as person
       from library_holds h join library_titles t on t.id=h.title_id left join library_copies c on c.id=h.copy_id left join campuses cm on cm.id=c.campus_id
            ${PERSON_JOINS("h.person_id")}
      where h.status in ('waiting','ready') and ${where}
      order by h.status='waiting', h.ready_until, h.requested_at, h.id ${tail}`,
    [ctx.today, campusScope(ctx, P), ...params],
  );
}

/** One title for library staff: its copies in scope, who has them and who is waiting. */
export async function getTitle(ctx: WorkspaceCtx, titleId: string) {
  assertStaff(ctx);
  if (!uuid.safeParse(titleId).success) throw notFound();
  const scope = campusScope(ctx, P);
  return ctxTx(ctx, async (tx) => {
    await lockTitle(tx, titleId);
    await settleTitle(tx, ctx, titleId);
    const title = (await one<TitleDetails>(tx, `select ${TITLE_COLS} from library_titles t where t.id=$1`, [titleId]))!;
    const copies = await many<TitleCopy>(
      tx,
      `select k.*,
              (select json_build_object('id', l.id, 'person_id', l.person_id, 'name', p.display_name, 'number', case when l.borrower_kind='learner' then sp.student_number else ep.employee_number end, 'due_on', l.due_on)
                 from library_loans l ${PERSON_JOINS("l.person_id")} where l.copy_id=k.id and l.closed_on is null) as loan,
              (select json_build_object('name', p.display_name, 'until', h.ready_until) from library_holds h join people p on p.id=h.person_id where h.copy_id=k.id and h.status='ready') as held_for
         from (${COPY_SELECT} where c.title_id=$1 and ($2::uuid[] is null or c.campus_id = any($2))) k
        order by array_position(array['available','set_aside','on_loan','lost','withdrawn'], k.state), lower(k.code)`,
      [titleId, scope],
    );
    const elsewhere = scope ? (await one<{ n: number }>(tx, "select count(*)::int as n from library_copies where title_id=$1 and status='active' and not campus_id = any($2::uuid[])", [titleId, scope]))!.n : 0;
    const queue: QueueRow[] = await holdRows(tx, ctx, "h.title_id=$3", [titleId]);
    return { title, copies, elsewhere, queue, canEditTitle: elsewhere === 0 };
  });
}

/** Holds to collect (copy in scope) or waiting (borrower in scope), for library staff. */
export async function listHolds(ctx: WorkspaceCtx, f: { state?: string; page?: number } = {}): Promise<Paged<HoldRow>> {
  assertStaff(ctx);
  const page = pageOf(f.page);
  const where =
    f.state === "waiting"
      ? "h.status='waiting' and ($2::uuid[] is null or sp.campus_id = any($2) or exists (select 1 from employee_campuses ec where ec.person_id=h.person_id and ec.campus_id = any($2)))"
      : "h.status='ready' and ($2::uuid[] is null or c.campus_id = any($2))";
  return ctxTx(ctx, async (tx) => {
    await settleExpired(tx, ctx);
    const n = await one<{ n: number }>(
      tx,
      `select count(*)::int as n from library_holds h left join library_copies c on c.id=h.copy_id left join student_profiles sp on sp.person_id=h.person_id where $1::date is not null and ${where}`,
      [ctx.today, campusScope(ctx, P)],
    );
    return { rows: await holdRows(tx, ctx, where, [], `limit ${LIBRARY_PAGE_SIZE} offset ${(page - 1) * LIBRARY_PAGE_SIZE}`), total: n!.n, page, pageSize: LIBRARY_PAGE_SIZE };
  });
}

// ───────────── Loans ─────────────

export interface LoanRow {
  id: string;
  copy_id: string;
  title_id: string;
  title: string;
  author: string | null;
  code: string;
  campus_id: string;
  campus_name: string;
  loaned_on: string;
  due_on: string;
  renewals: number;
  closed_on: string | null;
  outcome: "returned" | "lost" | null;
  /** A lost item that turned up again. */
  found: boolean;
  /** 0 when not overdue. */
  days_late: number;
  /** Message key saying why it can't be renewed, or null when it can. */
  renew_block: string | null;
}
type LoanRaw = Omit<LoanRow, "days_late" | "renew_block"> & { borrower_kind: PersonKind; person_id: string; waiting: boolean };
const LOAN_SELECT = `select l.id, l.copy_id, l.person_id, l.borrower_kind, l.loaned_on, l.due_on, l.renewals, l.closed_on, l.outcome, c.title_id, c.code, c.campus_id, cm.name as campus_name, t.title, t.author,
    exists (select 1 from library_loan_events e where e.loan_id=l.id and e.kind='found') as found,
    exists (select 1 from library_holds h where h.title_id=t.id and h.status='waiting') as waiting
  from library_loans l join library_copies c on c.id=l.copy_id join library_titles t on t.id=c.title_id join campuses cm on cm.id=c.campus_id`;

function renewBlock(l: LoanRaw, s: LibrarySettings, today: string): string | null {
  if (l.closed_on) return "library.error.loanClosed";
  if (l.renewals >= s.max_renewals) return "library.error.renewalsUsed";
  if (l.waiting) return "library.error.renewWaiting";
  if (addDays(today, loanDays(s, l.borrower_kind)) <= l.due_on) return "library.error.renewNoGain";
  return null;
}
function loanRow(l: LoanRaw, s: LibrarySettings, today: string): LoanRow {
  const { borrower_kind: _k, person_id: _p, waiting: _w, ...r } = l;
  return { ...r, days_late: !l.closed_on && l.due_on < today ? daysBetween(l.due_on, today) : 0, renew_block: renewBlock(l, s, today) };
}
const openCount = async (tx: Queryable, personId: string) => (await one<{ n: number }>(tx, "select count(*)::int as n from library_loans where person_id=$1 and closed_on is null", [personId]))!.n;

/** Learners and employees the caller may lend to. */
export async function findBorrowers(ctx: WorkspaceCtx, q: string) {
  assertStaff(ctx);
  return (await findServicePeople(ctx, P, q, KINDS)).map(({ person_id, display_name, local_name, number, detail }) => ({ person_id, display_name, local_name, number, detail }));
}

/**
 * The person who wants to borrow. Someone from another campus can still collect a copy that was set
 * aside for them here. A person who has left gets a plain answer; anyone else out of scope is "not found".
 */
async function borrower(tx: Queryable, ctx: WorkspaceCtx, personId: string, copyId: string): Promise<ServicePerson | "left"> {
  try {
    return await servicePerson(tx, ctx, P, personId, KINDS);
  } catch (e) {
    if (!(e instanceof AppError) || e.code !== "not_found") throw e;
  }
  if (await one(tx, "select 1 from library_holds where copy_id=$1 and person_id=$2 and status='ready'", [copyId, personId])) {
    const p = await currentPerson(tx, ctx, personId);
    if (p) return p;
  }
  const left = await one(
    tx,
    `select 1 from people p left join student_profiles sp on sp.person_id=p.id left join employee_profiles ep on ep.person_id=p.id
      where p.id=$2 and ${HAS_LEFT} and (sp.person_id is not null or ep.person_id is not null)
        and ($3::uuid[] is null or sp.campus_id = any($3) or exists (select 1 from employee_campuses ec where ec.person_id=p.id and ec.campus_id = any($3)))`,
    [ctx.today, personId, campusScope(ctx, P)],
  );
  if (left) return "left";
  throw notFound();
}

export interface LendCheck {
  copyId: string;
  code: string;
  title: string;
  author: string | null;
  campus: string;
  dueOn: string | null;
  /** Message key saying why this can't be lent, or null when it can. */
  refusal: string | null;
}

async function assess(tx: Queryable, ctx: WorkspaceCtx, personId: string, copy: CopyRow, title: LockedTitle): Promise<LendCheck & { kind: PersonKind | null }> {
  const s = await rules(tx);
  const who = await borrower(tx, ctx, personId, copy.id);
  const kind = who === "left" ? null : who.kind;
  let refusal: string | null = null;
  if (copy.status === "lost") refusal = "library.error.copyLost";
  else if (copy.status === "withdrawn") refusal = "library.error.copyWithdrawn";
  else if (title.archived_at) refusal = "library.error.titleArchived";
  else if (copy.state === "on_loan")
    refusal = (await one(tx, "select 1 from library_loans where copy_id=$1 and person_id=$2 and closed_on is null", [copy.id, personId])) ? "library.error.alreadyTheirs" : "library.error.onLoan";
  else if (copy.state === "set_aside" && !(await one(tx, "select 1 from library_holds where copy_id=$1 and person_id=$2 and status='ready'", [copy.id, personId]))) refusal = "library.error.setAside";
  else if (!kind) refusal = "library.error.borrowerLeft";
  else if ((await openCount(tx, personId)) >= maxLoans(s, kind)) refusal = "library.error.limit";
  return { copyId: copy.id, code: copy.code, title: title.title, author: title.author, campus: copy.campus_name, dueOn: kind ? addDays(ctx.today, loanDays(s, kind)) : null, refusal, kind };
}

const lendSchema = z.object({
  personId: z.string("library.error.chooseBorrower").uuid("library.error.chooseBorrower"),
  code,
  requestKey,
  /** The due date the librarian saw. If the rules changed meanwhile, they check again. */
  dueOn: z.string().optional(),
});

/** What would happen: the copy, its due date, and any reason it can't be lent. */
export async function checkLend(ctx: WorkspaceCtx, input: unknown): Promise<LendCheck> {
  assertStaff(ctx);
  const d = parse(lendSchema.pick({ personId: true, code: true }), input);
  return ctxTx(ctx, async (tx) => {
    const { copy, title } = await lockCopy(tx, ctx, { code: d.code });
    const { kind: _k, ...check } = await assess(tx, ctx, d.personId, copy, title);
    return check;
  });
}

/** Lend one copy. The same request key returns the first loan instead of lending again. */
export async function lendCopy(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; dueOn: string; replayed: boolean }> {
  assertStaff(ctx);
  const d = parse(lendSchema, input);
  try {
    return await ctxTx(ctx, async (tx) => {
      // Two desks lending to the same person wait for each other, so the limit holds.
      if (!(await one(tx, "select id from people where id=$1 for no key update", [d.personId]))) throw notFound();
      const { copy, title } = await lockCopy(tx, ctx, { code: d.code });
      const old = await one<{ id: string; person_id: string; copy_id: string; due_on: string }>(tx, "select id, person_id, copy_id, due_on from library_loans where request_key=$1", [d.requestKey]);
      if (old) {
        if (old.person_id !== d.personId || old.copy_id !== copy.id) throw conflict("library.error.requestReused");
        return { id: old.id, dueOn: old.due_on, replayed: true };
      }
      const check = await assess(tx, ctx, d.personId, copy, title);
      if (check.refusal) throw conflict(check.refusal);
      if (d.dueOn && d.dueOn !== check.dueOn) throw conflict("library.error.dueChanged");
      const loan = await one<{ id: string }>(
        tx,
        "insert into library_loans (institution_id, copy_id, person_id, borrower_kind, loaned_on, due_on, request_key, loaned_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
        [ctx.institution.id, copy.id, d.personId, check.kind, ctx.today, check.dueOn, d.requestKey, ctx.user.id],
      );
      await addEvent(tx, ctx, loan!.id, "loaned", check.dueOn);
      // Their hold on this title is done, even if another copy was set aside: that one goes to the next person.
      await tx.query("update library_holds set status='fulfilled', closed_at=now() where title_id=$1 and person_id=$2 and status in ('waiting','ready')", [title.id, d.personId]);
      await settleTitle(tx, ctx, title.id);
      return { id: loan!.id, dueOn: check.dueOn!, replayed: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "library_loans_open_uq")) throw conflict("library.error.onLoan");
    if (isUniqueViolation(e, "request_key")) throw conflict("library.error.requestReused");
    throw e;
  }
}

/** The open loan for a code, so the desk returns exactly that loan and a retry can't close a later one. */
export async function findReturn(ctx: WorkspaceCtx, copyCode: string): Promise<{ loanId: string }> {
  assertStaff(ctx);
  const d = parse(z.object({ code }), { code: copyCode });
  return ctxTx(ctx, async (tx) => {
    const { copy } = await lockCopy(tx, ctx, { code: d.code });
    const l = await one<{ id: string }>(tx, "select id from library_loans where copy_id=$1 and closed_on is null", [copy.id]);
    if (l) return { loanId: l.id };
    throw conflict(copy.status === "lost" ? "library.error.returnLost" : "library.error.notOnLoan");
  });
}

/** Read a loan the caller may act on, with its title locked and its queue up to date. */
async function lockLoan(tx: Queryable, ctx: WorkspaceCtx, loanId: string, allowed: (l: LoanRaw) => boolean): Promise<LoanRaw> {
  if (!uuid.safeParse(loanId).success) throw notFound();
  const read = () => one<LoanRaw>(tx, `${LOAN_SELECT} where l.id=$1`, [loanId]);
  const l = await read();
  if (!l || !allowed(l)) throw notFound();
  await lockTitle(tx, l.title_id);
  await settleTitle(tx, ctx, l.title_id);
  return (await read())!;
}
const forStaff = (ctx: WorkspaceCtx) => (l: LoanRaw) => inCampusScope(ctx, P, l.campus_id);

export interface ReturnResult {
  title: string;
  code: string;
  borrower: string;
  daysLate: number;
  /** The next person waiting: this copy goes on the collection shelf. */
  setAsideFor: { name: string; until: string } | null;
  replayed: boolean;
}

export async function returnLoan(ctx: WorkspaceCtx, loanId: string): Promise<ReturnResult> {
  assertStaff(ctx);
  return ctxTx(ctx, async (tx) => {
    const l = await lockLoan(tx, ctx, loanId, forStaff(ctx));
    if (l.outcome === "lost") throw conflict("library.error.returnLost");
    if (!l.closed_on) {
      await tx.query("update library_loans set closed_on=$2, outcome='returned', closed_by=$3 where id=$1", [l.id, ctx.today, ctx.user.id]);
      await addEvent(tx, ctx, l.id, "returned");
      await settleTitle(tx, ctx, l.title_id);
    }
    const p = await one<{ display_name: string }>(tx, "select display_name from people where id=$1", [l.person_id]);
    const next = await one<{ name: string; until: string }>(tx, "select p.display_name as name, h.ready_until as until from library_holds h join people p on p.id=h.person_id where h.copy_id=$1 and h.status='ready'", [l.copy_id]);
    const closed = l.closed_on ?? ctx.today;
    return { title: l.title, code: l.code, borrower: p!.display_name, daysLate: l.due_on < closed ? daysBetween(l.due_on, closed) : 0, setAsideFor: next, replayed: !!l.closed_on };
  });
}

/** The borrower lost it: the loan closes as lost and the copy leaves circulation. */
export async function loseLoan(ctx: WorkspaceCtx, loanId: string): Promise<void> {
  assertStaff(ctx);
  await ctxTx(ctx, async (tx) => {
    const l = await lockLoan(tx, ctx, loanId, forStaff(ctx));
    if (l.outcome === "lost") return;
    if (l.closed_on) throw conflict("library.error.loanClosed");
    await tx.query("update library_loans set closed_on=$2, outcome='lost', closed_by=$3 where id=$1", [l.id, ctx.today, ctx.user.id]);
    await tx.query("update library_copies set status='lost' where id=$1", [l.copy_id]);
    await addEvent(tx, ctx, l.id, "lost");
    await audit(tx, ctx.institution.id, "library.copy_status", "library_copy", l.copy_id, { from: "active", to: "lost" });
  });
}

/**
 * Give a loan a new due date, counted from today. `renewals` is the number the person was looking
 * at: pressing twice renews once. Library staff and the borrower use the same rules.
 */
export async function renewLoan(ctx: WorkspaceCtx, input: unknown): Promise<{ dueOn: string; replayed: boolean }> {
  assertModule(ctx, "library");
  if (!can(ctx, P) && !isBorrower(ctx)) throw forbidden();
  const d = parse(z.object({ loanId: uuid, renewals: z.coerce.number().int().min(0).max(1000) }), input);
  return ctxTx(ctx, async (tx) => {
    const l = await lockLoan(tx, ctx, d.loanId, (x) => forStaff(ctx)(x) || (isBorrower(ctx) && x.person_id === ctx.personId));
    if (!l.closed_on && l.renewals === d.renewals + 1) return { dueOn: l.due_on, replayed: true };
    const s = await rules(tx);
    const block = renewBlock(l, s, ctx.today);
    if (block) throw conflict(block);
    if (l.renewals !== d.renewals) throw conflict("library.error.loanChanged");
    if (!(await currentPerson(tx, ctx, l.person_id))) throw conflict("library.error.borrowerLeft");
    const due = addDays(ctx.today, loanDays(s, l.borrower_kind));
    await tx.query("update library_loans set due_on=$2, renewals=renewals+1 where id=$1", [l.id, due]);
    await addEvent(tx, ctx, l.id, "renewed", due);
    return { dueOn: due, replayed: false };
  });
}

// ───────────── Desk lists ─────────────

export interface DeskSummary {
  on_loan: number;
  overdue: number;
  ready: number;
  titles: number;
}
export async function deskSummary(ctx: WorkspaceCtx): Promise<DeskSummary> {
  assertStaff(ctx);
  return ctxTx(ctx, async (tx) => {
    await settleExpired(tx, ctx);
    const open = "from library_loans l join library_copies c on c.id=l.copy_id where l.closed_on is null and ($2::uuid[] is null or c.campus_id = any($2))";
    return (await one<DeskSummary>(
      tx,
      `select (select count(*)::int ${open}) as on_loan, (select count(*)::int ${open} and l.due_on < $1) as overdue,
              (select count(*)::int from library_holds h join library_copies c on c.id=h.copy_id where h.status='ready' and ($2::uuid[] is null or c.campus_id = any($2))) as ready,
              (select count(*)::int from library_titles where archived_at is null) as titles`,
      [ctx.today, campusScope(ctx, P)],
    ))!;
  });
}

export interface BorrowerView {
  person: { person_id: string; kind: PersonKind; display_name: string; local_name: string | null; number: string; detail: string | null; left: boolean };
  /** Open loans of copies in the caller's campuses. */
  open: LoanRow[];
  /** Every open loan counts towards the limit, wherever it was borrowed. */
  openTotal: number;
  limit: number;
  history: LoanRow[];
  ready: { id: string; title: string; code: string; ready_until: string }[];
}

/** One borrower for the desk, including someone who has left but still has something in scope. */
export async function getBorrower(ctx: WorkspaceCtx, personId: string): Promise<BorrowerView> {
  assertStaff(ctx);
  if (!uuid.safeParse(personId).success) throw notFound();
  const scope = campusScope(ctx, P);
  return ctxTx(ctx, async (tx) => {
    await settleExpired(tx, ctx);
    const p = await one<BorrowerView["person"] & { visible: boolean }>(
      tx,
      `select p.id as person_id, case when ${AS_LEARNER()} then 'learner' else 'employee' end as kind, ${PERSON_COLS()}, ${HAS_LEFT} as left,
              ($3::uuid[] is null or sp.campus_id = any($3) or exists (select 1 from employee_campuses ec where ec.person_id=p.id and ec.campus_id = any($3))
                or exists (select 1 from library_loans l join library_copies c on c.id=l.copy_id where l.person_id=p.id and c.campus_id = any($3))
                or exists (select 1 from library_holds h join library_copies c on c.id=h.copy_id where h.person_id=p.id and h.status='ready' and c.campus_id = any($3))) as visible
         from people p left join student_profiles sp on sp.person_id=p.id left join employee_profiles ep on ep.person_id=p.id
        where p.id=$2 and (sp.person_id is not null or ep.person_id is not null)`,
      [ctx.today, personId, scope],
    );
    if (!p?.visible) throw notFound();
    const s = await rules(tx);
    const inScope = "l.person_id=$1 and ($2::uuid[] is null or c.campus_id = any($2))";
    const open = await many<LoanRaw>(tx, `${LOAN_SELECT} where ${inScope} and l.closed_on is null order by l.due_on, l.id`, [personId, scope]);
    const history = await many<LoanRaw>(tx, `${LOAN_SELECT} where ${inScope} and l.closed_on is not null order by l.closed_on desc, l.created_at desc limit 50`, [personId, scope]);
    const ready = await many<BorrowerView["ready"][number]>(
      tx,
      `select h.id, t.title, c.code, h.ready_until from library_holds h join library_copies c on c.id=h.copy_id join library_titles t on t.id=h.title_id
        where h.person_id=$1 and h.status='ready' and ($2::uuid[] is null or c.campus_id = any($2)) order by h.ready_until`,
      [personId, scope],
    );
    const { visible: _v, ...person } = p;
    const row = (l: LoanRaw) => loanRow(l, s, ctx.today);
    return { person, open: open.map(row), openTotal: await openCount(tx, personId), limit: maxLoans(s, person.kind), history: history.map(row), ready };
  });
}

export interface LoanGroup {
  person_id: string;
  display_name: string;
  local_name: string | null;
  number: string;
  detail: string | null;
  left: boolean;
  has_account: boolean;
  /** Already reminded today. */
  reminded: boolean;
  days_late: number;
  loans: { id: string; title: string; code: string; due_on: string; campus_name: string; days_late: number }[];
}

/** Open loans grouped by person: only overdue ones, or all of them. Longest overdue first. */
export async function listLoans(ctx: WorkspaceCtx, f: { state?: string; q?: string; campusId?: string; page?: number } = {}): Promise<Paged<LoanGroup>> {
  assertStaff(ctx);
  const page = pageOf(f.page);
  const from = `from library_loans l join library_copies c on c.id=l.copy_id join library_titles t on t.id=c.title_id join campuses cm on cm.id=c.campus_id ${PERSON_JOINS("l.person_id")}
     where l.closed_on is null and ($2::uuid[] is null or c.campus_id = any($2)) and ($3::uuid is null or c.campus_id=$3) and ($4::boolean or l.due_on < $1::date)
       and ($5::text is null or p.display_name ilike $5 or p.local_name ilike $5 or sp.student_number ilike $5 or ep.employee_number ilike $5 or t.title ilike $5 or c.code ilike $5)`;
  const params = [ctx.today, campusScope(ctx, P), idOrNull(f.campusId), f.state === "open", likeTerm(f.q)];
  return ctxTx(ctx, async (tx) => {
    const n = await one<{ n: number }>(tx, `select count(distinct l.person_id)::int as n ${from}`, params);
    const rows = await many<LoanGroup>(
      tx,
      `with g as (
         select l.person_id, min(l.borrower_kind) as kind, min(l.due_on) as first_due,
                json_agg(json_build_object('id', l.id, 'title', t.title, 'code', c.code, 'due_on', l.due_on, 'campus_name', cm.name, 'days_late', greatest(0, $1::date - l.due_on)) order by l.due_on, l.id) as loans
           ${from} group by l.person_id)
       select g.person_id, ${PERSON_COLS("g.kind")}, ${HAS_LEFT} as left, greatest(0, $1::date - g.first_due) as days_late, g.loans,
              exists (select 1 from memberships m where m.person_id=g.person_id and m.status='active') as has_account,
              exists (select 1 from announcements a where a.kind='notice' and a.publish_key = 'library-overdue-' || g.person_id::text || '-' || $6::text) as reminded
         from g ${PERSON_JOINS("g.person_id")}
        order by g.first_due, lower(p.display_name), g.person_id limit ${LIBRARY_PAGE_SIZE} offset ${(page - 1) * LIBRARY_PAGE_SIZE}`,
      [...params, ctx.today],
    );
    return { rows, total: n!.n, page, pageSize: LIBRARY_PAGE_SIZE };
  });
}

/** Tell someone they have something overdue. One notice per person and day; it names no title. */
export async function remindOverdue(ctx: WorkspaceCtx, personId: string): Promise<{ sent: boolean }> {
  assertStaff(ctx);
  if (!uuid.safeParse(personId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const late = await one(
      tx,
      `select 1 from library_loans l join library_copies c on c.id=l.copy_id
        where l.person_id=$1 and l.closed_on is null and l.due_on < $2 and ($3::uuid[] is null or c.campus_id = any($3)) limit 1`,
      [personId, ctx.today, campusScope(ctx, P)],
    );
    if (!late) throw notFound("library.error.nothingOverdue");
    const person = await currentPerson(tx, ctx, personId);
    if (!person) throw conflict("library.error.remindLeft");
    if (!person.user_id) throw conflict("library.error.noAccount");
    // The key matches the "reminded today" check in listLoans.
    const n = await notifyUsers(tx, ctx, { userIds: [person.user_id], template: "library.notify.overdue", params: {}, linkPath: "/library", dedupeKey: `library-overdue-${personId}-${ctx.today}` });
    return { sent: n > 0 };
  });
}

// ───────────── The borrower's own page ─────────────

export interface MyHold {
  id: string;
  title_id: string;
  title: string;
  author: string | null;
  status: "waiting" | "ready";
  ready_until: string | null;
  campus_name: string | null;
  /** People who asked earlier. A number only, never who. */
  ahead: number;
}

/** My loans, my holds and my own loan history. */
export async function myLibrary(ctx: WorkspaceCtx): Promise<{ loans: LoanRow[]; holds: MyHold[]; history: LoanRow[] }> {
  assertBorrower(ctx);
  return ctxTx(ctx, async (tx) => {
    await settleExpired(tx, ctx);
    const s = await rules(tx);
    const mine = async (where: string) => (await many<LoanRaw>(tx, `${LOAN_SELECT} where l.person_id=$1 and ${where}`, [ctx.personId])).map((l) => loanRow(l, s, ctx.today));
    return {
      loans: await mine("l.closed_on is null order by l.due_on, l.id"),
      history: await mine("l.closed_on is not null order by l.closed_on desc, l.created_at desc limit 50"),
      holds: await many<MyHold>(
        tx,
        `select h.id, h.title_id, t.title, t.author, h.status, h.ready_until, cm.name as campus_name,
                (select count(*)::int from library_holds x where x.title_id=h.title_id and x.status='waiting' and h.status='waiting' and (x.requested_at, x.id) < (h.requested_at, h.id)) as ahead
           from library_holds h join library_titles t on t.id=h.title_id left join library_copies c on c.id=h.copy_id left join campuses cm on cm.id=c.campus_id
          where h.person_id=$1 and h.status in ('waiting','ready') order by h.status='waiting', h.ready_until, h.requested_at`,
        [ctx.personId],
      ),
    };
  });
}

export interface CatalogueRow {
  id: string;
  title: string;
  author: string | null;
  isbn: string | null;
  published_year: number | null;
  language: string | null;
  category: string | null;
  description: string | null;
  copies: number;
  available: number;
  /** The reader's own state only. */
  mine: "loan" | "hold" | null;
}

/** The catalogue for readers: how many copies are free, never who has the others. */
export async function searchCatalogue(ctx: WorkspaceCtx, f: TitleFilters = {}): Promise<Paged<CatalogueRow> & { categories: string[] }> {
  assertBorrower(ctx);
  return ctxTx(ctx, async (tx) => {
    await settleExpired(tx, ctx);
    const r = await titlePage(tx, { ...f, archived: false, availability: f.availability === "available" ? "available" : undefined }, null, false);
    const own = await many<{ title_id: string; mine: "loan" | "hold" }>(
      tx,
      `select c.title_id, 'loan' as mine from library_loans l join library_copies c on c.id=l.copy_id where l.person_id=$1 and l.closed_on is null and c.title_id = any($2::uuid[])
       union all select title_id, 'hold' from library_holds where person_id=$1 and status in ('waiting','ready') and title_id = any($2::uuid[])`,
      [ctx.personId, r.rows.map((x) => x.id)],
    );
    // A hold is listed after a loan, so a loan wins when both exist.
    const mine = new Map(own.reverse().map((o) => [o.title_id, o.mine]));
    return {
      ...r,
      rows: r.rows.map(({ id, title, author, isbn, published_year, language, category, description, copies, available }) => ({
        id,
        title,
        author,
        isbn,
        published_year,
        language,
        category,
        description,
        copies,
        available,
        mine: mine.get(id) ?? null,
      })),
      categories: await categories(tx),
    };
  });
}

/** Ask for a title when no copy is free. Asking again returns the hold they already have. */
export async function placeHold(ctx: WorkspaceCtx, titleId: string): Promise<{ id: string; replayed: boolean }> {
  assertBorrower(ctx);
  if (!uuid.safeParse(titleId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const t = await lockTitle(tx, titleId);
    if (t.archived_at) throw notFound();
    await settleTitle(tx, ctx, titleId);
    const mine = await one<{ id: string }>(tx, "select id from library_holds where title_id=$1 and person_id=$2 and status in ('waiting','ready')", [titleId, ctx.personId]);
    if (mine) return { id: mine.id, replayed: true };
    if (await one(tx, "select 1 from library_loans l join library_copies c on c.id=l.copy_id where c.title_id=$1 and l.person_id=$2 and l.closed_on is null", [titleId, ctx.personId])) throw conflict("library.error.holdHaveIt");
    const n = await one<{ copies: number; free: number }>(
      tx,
      `select count(*) filter (where c.status='active')::int as copies, count(*) filter (where ${COPY_STATE}='available')::int as free from library_copies c where c.title_id=$1`,
      [titleId],
    );
    if (!n!.copies) throw conflict("library.error.holdNoCopies");
    if (n!.free) throw conflict("library.error.holdAvailable");
    const h = await one<{ id: string }>(tx, "insert into library_holds (institution_id, title_id, person_id, created_by) values ($1,$2,$3,$4) returning id", [ctx.institution.id, titleId, ctx.personId, ctx.user.id]);
    return { id: h!.id, replayed: false };
  });
}

/** Cancel one's own hold, or (library staff) one for a borrower or a copy in scope. */
export async function cancelHold(ctx: WorkspaceCtx, holdId: string): Promise<void> {
  assertModule(ctx, "library");
  if (!can(ctx, P) && !isBorrower(ctx)) throw forbidden();
  if (!uuid.safeParse(holdId).success) throw notFound();
  await ctxTx(ctx, async (tx) => {
    const h = await one<{ title_id: string }>(
      tx,
      `select h.title_id from library_holds h left join library_copies c on c.id=h.copy_id left join student_profiles sp on sp.person_id=h.person_id
        where h.id=$1 and (h.person_id=$2 or ($3::uuid[] is null or c.campus_id = any($3) or sp.campus_id = any($3)
              or exists (select 1 from employee_campuses ec where ec.person_id=h.person_id and ec.campus_id = any($3))))`,
      // Without library.manage the campus list is empty: only the person's own hold matches.
      [holdId, isBorrower(ctx) ? ctx.personId : null, can(ctx, P) ? campusScope(ctx, P) : []],
    );
    if (!h) throw notFound();
    await lockTitle(tx, h.title_id);
    await tx.query("update library_holds set status='cancelled', closed_at=now() where id=$1 and status in ('waiting','ready')", [holdId]);
    await settleTitle(tx, ctx, h.title_id);
  });
}

// ───────────── Leaving ─────────────

/** For the offboarding page: how many library items this employee still has. A number, never titles. */
export async function openLoansForLeaver(ctx: WorkspaceCtx, personId: string): Promise<number> {
  assertModule(ctx, "library");
  assertCan(ctx, "employees.offboard");
  if (!uuid.safeParse(personId).success) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const e = await one(
      tx,
      "select 1 from employee_profiles ep where ep.person_id=$1 and ($2::uuid[] is null or exists (select 1 from employee_campuses ec where ec.person_id=ep.person_id and ec.campus_id = any($2)))",
      [personId, campusScope(ctx, "employees.offboard")],
    );
    if (!e) throw notFound();
    return openCount(tx, personId);
  });
}
