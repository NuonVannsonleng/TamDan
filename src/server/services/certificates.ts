// Certificates: templates, issuing, revoking, reissuing and the public check.
// - The wording is filled in and stored when a certificate is issued. Nothing in an issued
//   certificate changes afterwards; the database allows only the revocation columns to be written.
// - What is issued is what was previewed: the preview returns a fingerprint of the wording, the
//   date and the list of people, and issuing refuses when any of those changed in between.
// - Nobody issues a certificate to themselves or to a learner they are guardian of.
// - A certificate records what the institution confirms. TamDan never presents it as an official
//   or government-recognised qualification.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { many, one, systemQuery, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, inCampusScope, moduleEnabled, type WorkspaceCtx } from "../access/context";
import type { Locale } from "@/lib/i18n";
import { fillWording, hasUnknownPlaceholder, NUMBER_TO_COME, printedDate, usedPlaceholders } from "@/app/w/[slug]/certificates/wording";
import { rateLimit } from "../auth/rate-limit";
import { audit } from "./audit";
import { nextDocumentNumber } from "./finance-core";
import { servicePerson } from "./service-people";

export const CERTIFICATES_PAGE = 50;

const uuid = z.string().uuid("v.invalid");
const optUuid = z.preprocess((v) => v || null, uuid.nullable());
const isUuid = (s: unknown): s is string => uuid.safeParse(s).success;

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

function assertManager(ctx: WorkspaceCtx) {
  assertModule(ctx, "certificates");
  assertCan(ctx, "certificates.manage");
}

const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const likeTerm = (q: string | undefined) => `%${(q ?? "").trim().slice(0, 80).replace(/[\\%_]/g, "\\$&")}%`;

// ───────────── Templates ─────────────

export interface CertificateTemplate {
  id: string;
  name: string;
  title: string;
  body: string;
  signatory_name: string | null;
  signatory_title: string | null;
  language: Locale;
  archived: boolean;
}
const TEMPLATE_COLUMNS = "id, name, title, body, signatory_name, signatory_title, language, archived_at is not null as archived";

/** Templates belong to the whole institution, so changing them needs the permission for every campus. */
export const canEditTemplates = (ctx: WorkspaceCtx) => can(ctx, "certificates.manage") && campusScope(ctx, "certificates.manage") === null;

function assertTemplateEditor(ctx: WorkspaceCtx) {
  assertManager(ctx);
  if (!canEditTemplates(ctx)) throw forbidden("certificates.error.templatesWhole");
}

const optText = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : (v ?? null)), z.string().max(max, "v.invalid").nullable());
const required = (max: number) => z.string({ error: "v.required" }).trim().min(1, "v.required").max(max, "v.invalid");
const templateSchema = z.object({
  name: required(120),
  title: required(120).refine((s) => !/[{}]/.test(s), "certificates.error.headingPlaceholder"),
  body: required(1200).refine((s) => !hasUnknownPlaceholder(s), "certificates.error.unknownPlaceholder"),
  signatoryName: optText(120),
  signatoryTitle: optText(120),
  language: z.enum(["en", "km"]),
});

export async function listTemplates(ctx: WorkspaceCtx): Promise<CertificateTemplate[]> {
  assertManager(ctx);
  return ctxTx(ctx, (tx) => many<CertificateTemplate>(tx, `select ${TEMPLATE_COLUMNS} from certificate_templates order by archived_at is not null, lower(name)`));
}

async function templateById(tx: Queryable, id: unknown): Promise<CertificateTemplate> {
  const t = isUuid(id) ? await one<CertificateTemplate>(tx, `select ${TEMPLATE_COLUMNS} from certificate_templates where id=$1`, [id]) : null;
  if (!t) throw notFound();
  return t;
}

export async function getTemplate(ctx: WorkspaceCtx, id: string): Promise<CertificateTemplate> {
  assertManager(ctx);
  return ctxTx(ctx, (tx) => templateById(tx, id));
}

/** Create (with `requestKey`, which becomes the id) or change (with `templateId`) a template. */
export async function saveTemplate(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertTemplateEditor(ctx);
  const { templateId, requestKey } = parse(z.object({ templateId: optUuid, requestKey: optUuid }), input);
  const d = parse(templateSchema, input);
  const vals = [d.name, d.title, d.body, d.signatoryName, d.signatoryTitle, d.language];
  try {
    return await ctxTx(ctx, async (tx) => {
      if (templateId) {
        const t = await templateById(tx, templateId);
        if (t.archived) throw conflict("certificates.error.templateArchived");
        await tx.query("update certificate_templates set name=$1, title=$2, body=$3, signatory_name=$4, signatory_title=$5, language=$6, updated_at=now() where id=$7", [...vals, t.id]);
        await audit(tx, ctx.institution.id, "certificate_template.updated", "certificate_template", t.id, {});
        return { id: t.id };
      }
      if (!requestKey) throw invalid({ requestKey: "v.required" });
      const made = await one<{ id: string }>(
        tx,
        `insert into certificate_templates (name, title, body, signatory_name, signatory_title, language, id, institution_id, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing returning id`,
        [...vals, requestKey, ctx.institution.id, ctx.user.id],
      );
      if (made) {
        await audit(tx, ctx.institution.id, "certificate_template.created", "certificate_template", made.id, {});
        return made;
      }
      const p = await one<CertificateTemplate>(tx, `select ${TEMPLATE_COLUMNS} from certificate_templates where id=$1`, [requestKey]);
      if (!p || JSON.stringify([p.name, p.title, p.body, p.signatory_name, p.signatory_title, p.language]) !== JSON.stringify(vals)) throw conflict("certificates.error.keyReused");
      return { id: p.id };
    });
  } catch (e) {
    if (isUniqueViolation(e, "certificate_templates_name_uq")) throw invalid({ name: "certificates.error.nameTaken" });
    throw e;
  }
}

/** Put a template away or bring it back. Certificates issued from it are not affected. */
export async function archiveTemplate(ctx: WorkspaceCtx, templateId: string, archived: boolean): Promise<void> {
  assertTemplateEditor(ctx);
  try {
    await ctxTx(ctx, async (tx) => {
      const t = await templateById(tx, templateId);
      if (t.archived === archived) return;
      await tx.query("update certificate_templates set archived_at=case when $2 then now() end, updated_at=now() where id=$1", [t.id, archived]);
      await audit(tx, ctx.institution.id, archived ? "certificate_template.archived" : "certificate_template.restored", "certificate_template", t.id, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "certificate_templates_name_uq")) throw conflict("certificates.error.nameTaken");
    throw e;
  }
}

// ───────────── Who receives it ─────────────

export type RecipientState = "ready" | "duplicate" | "self" | "guardian";
export interface Recipient {
  person_id: string;
  /** Exactly as printed. */
  name: string;
  number: string | null;
  detail: string | null;
  body: string;
  state: RecipientState;
  /** No event is involved, but this person already holds a valid certificate from this template. */
  has_other: boolean;
}
export interface IssuePreview {
  heading: string;
  signatory_name: string | null;
  signatory_title: string | null;
  language: Locale;
  issued_on: string;
  event_title: string | null;
  programme: string | null;
  rows: Recipient[];
  fingerprint: string;
}

interface PersonRow {
  person_id: string;
  display_name: string;
  local_name: string | null;
  latin_name: string | null;
  number: string | null;
  detail: string | null;
  campus_id: string | null;
}
interface Composed {
  template: CertificateTemplate;
  eventId: string | null;
  eventTitle: string | null;
  programme: string | null;
  people: (PersonRow & { name: string; state: RecipientState; has_other: boolean })[];
  fingerprint: string;
}

/** The name in the certificate's script when the record has one, otherwise the name as recorded. */
const printedName = (p: Pick<PersonRow, "display_name" | "local_name" | "latin_name">, lang: Locale) => (lang === "km" ? p.local_name : p.latin_name)?.trim() || p.display_name;

const wording = (c: Pick<Composed, "template" | "eventTitle" | "programme">, name: string, number: string, issuedOn: string) =>
  fillWording(c.template.body, { name, number, event: c.eventTitle ?? "", programme: c.programme ?? "", date: printedDate(issuedOn, c.template.language) });

/** Refuse a gap in the wording instead of printing one. */
function assertComplete(t: CertificateTemplate, eventTitle: string | null, programme: string | null) {
  const used = usedPlaceholders(t.body);
  if (used.has("event") && !eventTitle) throw invalid({ eventId: "certificates.error.eventMissing" }, "certificates.error.eventMissing");
  if (used.has("programme") && !programme) throw invalid({ programId: "certificates.error.programmeMissing" }, "certificates.error.programmeMissing");
}

/** Learners this user is guardian of, also through a link that is unverified or expired. */
async function wards(tx: Queryable, ctx: WorkspaceCtx): Promise<Set<string>> {
  return new Set((await many<{ id: string }>(tx, "select student_person_id as id from guardian_links where guardian_person_id=$1 and revoked_at is null", [ctx.personId])).map((r) => r.id));
}

const targetSchema = z.object({ templateId: uuid, target: z.enum(["person", "section", "event"]), personId: optUuid, sectionId: optUuid, eventId: optUuid, programId: optUuid });
type Target = z.output<typeof targetSchema>;

const CLASSES = `(select string_agg(distinct s.name, ', ') from enrollments en join sections s on s.id=en.section_id
                   where en.person_id=p.id and en.start_date <= $2 and (en.end_date is null or en.end_date >= $2))`;

async function compose(tx: Queryable, ctx: WorkspaceCtx, d: Target): Promise<Composed> {
  const scope = campusScope(ctx, "certificates.manage");
  const template = await templateById(tx, d.templateId);
  if (template.archived) throw conflict("certificates.error.templateArchived");
  if (d.target === "event" && !d.eventId) throw invalid({ eventId: "v.required" });
  if (d.target === "person" && !d.personId) throw invalid({ personId: "v.required" });
  if (d.target === "section" && !d.sectionId) throw invalid({ sectionId: "v.required" });

  let event: { id: string; title: string; campus_id: string | null } | null = null;
  if (d.eventId) {
    assertModule(ctx, "events");
    const e = await one<{ id: string; title: string; campus_id: string | null; status: string; start_date: string }>(
      tx,
      "select id, title, campus_id, status, start_date from events where id=$1 and ($2::uuid[] is null or campus_id = any($2::uuid[]))",
      [d.eventId, scope],
    );
    if (!e || e.status === "draft") throw notFound();
    if (e.status === "cancelled") throw conflict("certificates.error.eventCancelled");
    if (e.start_date > ctx.today) throw conflict("certificates.error.eventNotYet");
    event = e;
  }

  let programId = d.programId;
  let people: PersonRow[] = [];
  if (d.target === "person") {
    const p = await servicePerson(tx, ctx, "certificates.manage", d.personId!, ["learner", "employee"]);
    const names = (await one<{ latin_name: string | null }>(tx, "select latin_name from people where id=$1", [p.person_id]))!;
    people = [{ ...p, latin_name: names.latin_name, campus_id: p.campus_ids.find((c) => !scope || scope.includes(c)) ?? null }];
  } else if (d.target === "section") {
    const s = await one<{ campus_id: string; program_id: string | null }>(tx, "select campus_id, program_id from sections where id=$1", [d.sectionId]);
    if (!s || !inCampusScope(ctx, "certificates.manage", s.campus_id)) throw notFound();
    programId ??= s.program_id;
    people = await many<PersonRow>(
      tx,
      `select p.id as person_id, p.display_name, p.local_name, p.latin_name, sp.student_number as number, ${CLASSES} as detail, $3::uuid as campus_id
         from people p join student_profiles sp on sp.person_id=p.id and sp.status='active'
        where exists (select 1 from enrollments e where e.section_id=$1 and e.person_id=p.id and e.start_date <= $2 and (e.end_date is null or e.end_date >= $2))
        order by lower(p.display_name), p.id`,
      [d.sectionId, ctx.today, s.campus_id],
    );
  } else {
    people = await many<PersonRow>(
      tx,
      `select p.id as person_id, p.display_name, p.local_name, p.latin_name, coalesce(sp.student_number, ep.employee_number) as number,
              case when sp.person_id is not null then ${CLASSES} else ep.job_title end as detail,
              coalesce($3::uuid, sp.campus_id, (select ec.campus_id from employee_campuses ec where ec.person_id=p.id order by ec.campus_id limit 1)) as campus_id
         from event_registrations r join people p on p.id=r.person_id
         left join student_profiles sp on sp.person_id=p.id left join employee_profiles ep on ep.person_id=p.id
        where r.event_id=$1 and r.status='registered' and r.attended order by lower(p.display_name), p.id`,
      [event!.id, ctx.today, event!.campus_id],
    );
  }
  let programme: string | null = null;
  if (programId) {
    const pr = await one<{ name: string }>(tx, "select name from programs where id=$1", [programId]);
    if (!pr) throw notFound();
    programme = pr.name;
  }
  assertComplete(template, event?.title ?? null, programme);

  const mine = await wards(tx, ctx);
  const held = new Set(
    (
      await many<{ id: string }>(
        tx,
        "select distinct person_id as id from certificates where template_id=$1 and event_id is not distinct from $2::uuid and revoked_on is null and person_id = any($3::uuid[])",
        [template.id, event?.id ?? null, people.map((p) => p.person_id)],
      )
    ).map((r) => r.id),
  );
  const rows = people.map((p) => {
    const has = held.has(p.person_id);
    const state: RecipientState = p.person_id === ctx.personId ? "self" : mine.has(p.person_id) ? "guardian" : event && has ? "duplicate" : "ready";
    return { ...p, name: printedName(p, template.language), state, has_other: !event && has };
  });
  return {
    template,
    eventId: event?.id ?? null,
    eventTitle: event?.title ?? null,
    programme,
    people: rows,
    fingerprint: fingerprint(ctx, template, event?.title ?? null, programme, rows),
  };
}

const fingerprint = (ctx: WorkspaceCtx, t: CertificateTemplate, event: string | null, programme: string | null, people: { person_id: string; name: string }[]) =>
  sha([t.id, t.title, t.body, t.signatory_name, t.signatory_title, t.language, event, programme, ctx.today, people.map((p) => [p.person_id, p.name]).sort((a, b) => (a[0] < b[0] ? -1 : 1))]);

function previewOf(ctx: WorkspaceCtx, c: Composed): IssuePreview {
  return {
    heading: c.template.title,
    signatory_name: c.template.signatory_name,
    signatory_title: c.template.signatory_title,
    language: c.template.language,
    issued_on: ctx.today,
    event_title: c.eventTitle,
    programme: c.programme,
    rows: c.people.map((p) => ({
      person_id: p.person_id,
      name: p.name,
      number: p.number,
      detail: p.detail,
      body: wording(c, p.name, NUMBER_TO_COME, ctx.today),
      state: p.state,
      has_other: p.has_other,
    })),
    fingerprint: c.fingerprint,
  };
}

/** The exact list and wording, before anything is issued. */
export async function previewIssue(ctx: WorkspaceCtx, input: unknown): Promise<IssuePreview> {
  assertManager(ctx);
  const d = parse(targetSchema, input);
  return ctxTx(ctx, async (tx) => previewOf(ctx, await compose(tx, ctx, d)));
}

// ───────────── Issuing ─────────────

export interface IssueResult {
  issued: { id: string; number: string; person_id: string; name: string }[];
  skipped: { person_id: string; name: string; reason: Exclude<RecipientState, "ready"> }[];
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 20 characters of 5 random bits each: 100 bits. */
const newCode = () => [...randomBytes(20)].map((b) => ALPHABET[b & 31]).join("");

/** One issuing transaction at a time per institution, so a repeated request waits for the first. */
const issueLock = (tx: Queryable, ctx: WorkspaceCtx) => tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`certificates:${ctx.institution.id}`]);

/**
 * The stored request key is "<key>:<hash of the input>", so a repeat with the same input is
 * recognised and the same key with other input is refused.
 */
async function earlier(tx: Queryable, ctx: WorkspaceCtx, requestKey: string, stored: string) {
  const rows = await many<{ id: string; number: string; person_id: string; name: string; request_key: string; issued_by: string }>(
    tx,
    "select id, number, person_id, recipient_name as name, request_key, issued_by from certificates where request_key like $1 order by created_at, number",
    [`${requestKey}:%`],
  );
  if (rows.some((r) => r.request_key !== stored || r.issued_by !== ctx.user.id)) throw conflict("certificates.error.keyReused");
  return rows.map(({ id, number, person_id, name }) => ({ id, number, person_id, name }));
}

async function defaultCampus(tx: Queryable, ctx: WorkspaceCtx): Promise<string> {
  const c = await one<{ id: string }>(tx, "select id from campuses where archived_at is null and ($1::uuid[] is null or id = any($1::uuid[])) order by is_default desc, name limit 1", [
    campusScope(ctx, "certificates.manage"),
  ]);
  if (!c) throw notFound();
  return c.id;
}

async function insertCertificate(
  tx: Queryable,
  ctx: WorkspaceCtx,
  c: Pick<Composed, "template" | "eventId" | "eventTitle" | "programme">,
  p: { person_id: string; name: string; campus_id: string | null },
  requestKey: string,
  replacesId: string | null,
) {
  const number = await nextDocumentNumber(tx, ctx.institution.id, "certificate");
  const t = c.template;
  const r = await one<{ id: string }>(
    tx,
    `insert into certificates (institution_id, number, verify_code, template_id, person_id, campus_id, event_id, recipient_name, title, body, signatory_name, signatory_title,
                               language, issued_on, issued_by, request_key, replaces_id, institution_name)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
    [
      ctx.institution.id,
      number,
      newCode(),
      t.id,
      p.person_id,
      p.campus_id ?? (await defaultCampus(tx, ctx)),
      c.eventId,
      p.name,
      t.title,
      wording(c, p.name, number, ctx.today),
      t.signatory_name,
      t.signatory_title,
      t.language,
      ctx.today,
      ctx.user.id,
      requestKey,
      replacesId,
      ctx.institution.name,
    ],
  );
  return { id: r!.id, number, person_id: p.person_id, name: p.name };
}

const issueSchema = targetSchema.extend({
  personIds: z.array(uuid).min(1, "certificates.error.nobodyChosen").max(2000, "v.invalid"),
  fingerprint: z.string().length(64, "v.invalid"),
  requestKey: uuid,
});

/**
 * Issue to the chosen people of a previewed list. People who already hold a valid certificate of
 * this template for this event are skipped and reported, as are the issuer and their own learners.
 */
export async function issueCertificates(ctx: WorkspaceCtx, input: unknown): Promise<IssueResult> {
  assertManager(ctx);
  const d = parse(issueSchema, input);
  const chosen = [...new Set(d.personIds)].sort();
  const stored = `${d.requestKey}:${sha([d.templateId, d.target, d.personId, d.sectionId, d.eventId, d.programId, chosen]).slice(0, 24)}`;
  return ctxTx(ctx, async (tx) => {
    await issueLock(tx, ctx);
    const before = await earlier(tx, ctx, d.requestKey, stored);
    if (before.length) {
      const done = new Set(before.map((r) => r.person_id));
      const mine = await wards(tx, ctx);
      const rest = await many<{ person_id: string; display_name: string }>(tx, "select id as person_id, display_name from people where id = any($1::uuid[]) order by lower(display_name)", [
        chosen.filter((id) => !done.has(id)),
      ]);
      return {
        issued: before,
        skipped: rest.map((p) => ({ person_id: p.person_id, name: p.display_name, reason: p.person_id === ctx.personId ? "self" : mine.has(p.person_id) ? "guardian" : "duplicate" })),
      };
    }
    const c = await compose(tx, ctx, d);
    const byId = new Map(c.people.map((p) => [p.person_id, p]));
    if (c.fingerprint !== d.fingerprint || chosen.some((id) => !byId.has(id))) throw conflict("certificates.error.previewChanged");
    if (d.target === "person") {
      const s = c.people[0].state;
      if (s === "self" || s === "guardian") throw forbidden(`certificates.error.${s}`);
    }
    const out: IssueResult = { issued: [], skipped: [] };
    const picked = new Set(chosen);
    for (const p of c.people) {
      if (!picked.has(p.person_id)) continue;
      if (p.state !== "ready") out.skipped.push({ person_id: p.person_id, name: p.name, reason: p.state });
      else out.issued.push(await insertCertificate(tx, ctx, c, p, stored, null));
    }
    if (out.issued.length)
      await audit(tx, ctx.institution.id, "certificates.issued", "certificate_template", c.template.id, {
        numbers: out.issued.length > 1 ? `${out.issued[0].number}–${out.issued[out.issued.length - 1].number}` : out.issued[0].number,
        issued: out.issued.length,
        skipped: out.skipped.length,
        eventId: c.eventId,
      });
    return out;
  });
}

// ───────────── Revoke and reissue ─────────────

interface CertRow {
  id: string;
  number: string;
  template_id: string;
  person_id: string;
  campus_id: string;
  event_id: string | null;
  revoked_on: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

async function managedCertificate(tx: Queryable, ctx: WorkspaceCtx, id: unknown): Promise<CertRow> {
  const c = isUuid(id)
    ? await one<CertRow>(tx, "select id, number, template_id, person_id, campus_id, event_id, revoked_on, revoked_by, revoke_reason from certificates where id=$1 for update", [id])
    : null;
  if (!c || !inCampusScope(ctx, "certificates.manage", c.campus_id)) throw notFound();
  return c;
}

/** Revoke with a reason. The reason stays with the managers; the holder and the public see only "revoked". */
export async function revokeCertificate(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertManager(ctx);
  const d = parse(z.object({ certificateId: uuid, reason: required(500) }), input);
  return ctxTx(ctx, async (tx) => {
    const c = await managedCertificate(tx, ctx, d.certificateId);
    if (c.person_id === ctx.personId) throw forbidden("certificates.error.ownRecord");
    if (c.revoked_on) {
      if (c.revoked_by !== ctx.user.id || c.revoke_reason !== d.reason) throw conflict("certificates.error.alreadyRevoked");
      return { id: c.id };
    }
    await tx.query("update certificates set revoked_on=$2, revoked_by=$3, revoke_reason=$4 where id=$1", [c.id, ctx.today, ctx.user.id, d.reason]);
    await audit(tx, ctx.institution.id, "certificate.revoked", "certificate", c.id, { number: c.number });
    return { id: c.id };
  });
}

const reissueSchema = z.object({ certificateId: uuid, programId: optUuid });

/** A replacement uses the template and the person's name as they are now; the event stays the same. */
async function composeReissue(tx: Queryable, ctx: WorkspaceCtx, old: CertRow, programId: string | null): Promise<Composed> {
  if (!old.revoked_on) throw conflict("certificates.error.revokeFirst");
  if (old.person_id === ctx.personId) throw forbidden("certificates.error.self");
  if ((await wards(tx, ctx)).has(old.person_id)) throw forbidden("certificates.error.guardian");
  if (await one(tx, "select 1 from certificates where replaces_id=$1", [old.id])) throw conflict("certificates.error.alreadyReplaced");
  if (old.event_id && (await one(tx, "select 1 from certificates where event_id=$1 and template_id=$2 and person_id=$3 and revoked_on is null", [old.event_id, old.template_id, old.person_id])))
    throw conflict("certificates.error.alreadyValid");
  const template = await templateById(tx, old.template_id);
  const eventTitle = old.event_id ? (await one<{ title: string }>(tx, "select title from events where id=$1", [old.event_id]))!.title : null;
  const pr = programId ? await one<{ name: string }>(tx, "select name from programs where id=$1", [programId]) : null;
  if (programId && !pr) throw notFound();
  const programme = pr?.name ?? null;
  assertComplete(template, eventTitle, programme);
  const p = (await one<PersonRow>(
    tx,
    `select p.id as person_id, p.display_name, p.local_name, p.latin_name, coalesce(sp.student_number, ep.employee_number) as number,
            case when sp.person_id is not null then ${CLASSES} else ep.job_title end as detail, $3::uuid as campus_id
       from people p left join student_profiles sp on sp.person_id=p.id left join employee_profiles ep on ep.person_id=p.id where p.id=$1`,
    [old.person_id, ctx.today, old.campus_id],
  ))!;
  const people = [{ ...p, name: printedName(p, template.language), state: "ready" as const, has_other: false }];
  return { template, eventId: old.event_id, eventTitle, programme, people, fingerprint: fingerprint(ctx, template, eventTitle, programme, people) };
}

export async function previewReissue(ctx: WorkspaceCtx, input: unknown): Promise<IssuePreview> {
  assertManager(ctx);
  const d = parse(reissueSchema, input);
  return ctxTx(ctx, async (tx) => previewOf(ctx, await composeReissue(tx, ctx, await managedCertificate(tx, ctx, d.certificateId), d.programId)));
}

/** Issue one replacement for a revoked certificate, linked to it, with a new number and code. */
export async function reissueCertificate(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; number: string }> {
  assertManager(ctx);
  const d = parse(reissueSchema.extend({ fingerprint: z.string().length(64, "v.invalid"), requestKey: uuid }), input);
  const stored = `${d.requestKey}:${sha(["reissue", d.certificateId, d.programId]).slice(0, 24)}`;
  return ctxTx(ctx, async (tx) => {
    await issueLock(tx, ctx);
    const old = await managedCertificate(tx, ctx, d.certificateId);
    const [before] = await earlier(tx, ctx, d.requestKey, stored);
    if (before) return { id: before.id, number: before.number };
    const c = await composeReissue(tx, ctx, old, d.programId);
    if (c.fingerprint !== d.fingerprint) throw conflict("certificates.error.previewChanged");
    const made = await insertCertificate(tx, ctx, c, c.people[0], stored, old.id);
    await audit(tx, ctx.institution.id, "certificate.reissued", "certificate", made.id, { number: made.number, replaces: old.number });
    return { id: made.id, number: made.number };
  });
}

// ───────────── Reading ─────────────

export interface CertificateSummary {
  id: string;
  number: string;
  recipient_name: string;
  title: string;
  template_name: string;
  event_title: string | null;
  issued_on: string;
  revoked: boolean;
}
export const CERTIFICATE_STATES = ["all", "valid", "revoked"] as const;
export type CertificateState = (typeof CERTIFICATE_STATES)[number];

export async function listCertificates(
  ctx: WorkspaceCtx,
  f: { q?: string; state?: CertificateState; templateId?: string; page?: number } = {},
): Promise<{ rows: CertificateSummary[]; total: number; page: number; pages: number }> {
  assertManager(ctx);
  return ctxTx(ctx, async (tx) => {
    const from = `from certificates c join certificate_templates t on t.id=c.template_id left join events e on e.id=c.event_id join people p on p.id=c.person_id
      where ($1::uuid[] is null or c.campus_id = any($1::uuid[])) and ($2::text = 'all' or (c.revoked_on is not null) = ($2::text = 'revoked')) and ($3::uuid is null or c.template_id=$3::uuid)
        and (c.recipient_name ilike $4 or p.display_name ilike $4 or p.local_name ilike $4 or c.number ilike $4)`;
    const args = [campusScope(ctx, "certificates.manage"), f.state ?? "all", isUuid(f.templateId) ? f.templateId : null, likeTerm(f.q)];
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n ${from}`, args))!.n;
    const pages = Math.max(1, Math.ceil(total / CERTIFICATES_PAGE));
    const page = Math.min(Math.max(1, Math.trunc(f.page ?? 1) || 1), pages);
    const rows = await many<CertificateSummary>(
      tx,
      `select c.id, c.number, c.recipient_name, c.title, t.name as template_name, e.title as event_title, c.issued_on, c.revoked_on is not null as revoked ${from}
        order by c.issued_on desc, c.number desc limit ${CERTIFICATES_PAGE} offset $5`,
      [...args, (page - 1) * CERTIFICATES_PAGE],
    );
    return { rows, total, page, pages };
  });
}

/** What is printed, plus whether it is still valid. */
export interface CertificateView {
  id: string;
  /** The institution as it was called on the day of issue. */
  institution_name: string;
  number: string;
  verify_code: string;
  recipient_name: string;
  title: string;
  body: string;
  signatory_name: string | null;
  signatory_title: string | null;
  language: Locale;
  issued_on: string;
  revoked: boolean;
  /** Managers only, and never for their own certificate. */
  manage: null | {
    template_name: string;
    event_title: string | null;
    revoked_on: string | null;
    revoke_reason: string | null;
    replaces: { id: string; number: string } | null;
    replaced_by: { id: string; number: string } | null;
    needs_programme: boolean;
  };
}
const VIEW = "c.id, c.institution_name, c.number, c.verify_code, c.recipient_name, c.title, c.body, c.signatory_name, c.signatory_title, c.language, c.issued_on, c.revoked_on is not null as revoked";

/** One certificate for its holder or a manager in scope. Guardians and everyone else: "not found". */
export async function getCertificate(ctx: WorkspaceCtx, id: string): Promise<CertificateView> {
  assertModule(ctx, "certificates");
  if (!isUuid(id)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const r = await one<Omit<CertificateView, "manage"> & { person_id: string; campus_id: string }>(tx, `select ${VIEW}, c.person_id, c.campus_id from certificates c where c.id=$1`, [id]);
    if (!r) throw notFound();
    const { person_id, campus_id, ...view } = r;
    if (person_id === ctx.personId) return { ...view, manage: null };
    if (!inCampusScope(ctx, "certificates.manage", campus_id)) throw notFound();
    const m = (await one<{
      template_name: string;
      template_body: string;
      event_title: string | null;
      revoked_on: string | null;
      revoke_reason: string | null;
      replaces: { id: string; number: string } | null;
      replaced_by: { id: string; number: string } | null;
    }>(
      tx,
      `select t.name as template_name, t.body as template_body, e.title as event_title, c.revoked_on, c.revoke_reason,
              (select json_build_object('id', o.id, 'number', o.number) from certificates o where o.id=c.replaces_id) as replaces,
              (select json_build_object('id', n.id, 'number', n.number) from certificates n where n.replaces_id=c.id limit 1) as replaced_by
         from certificates c join certificate_templates t on t.id=c.template_id left join events e on e.id=c.event_id where c.id=$1`,
      [id],
    ))!;
    const { template_body, ...rest } = m;
    return { ...view, manage: { ...rest, needs_programme: usedPlaceholders(template_body).has("programme") } };
  });
}

/** The signed-in person's own certificates. */
export async function listMyCertificates(ctx: WorkspaceCtx): Promise<Pick<CertificateView, "id" | "number" | "title" | "recipient_name" | "issued_on" | "revoked">[]> {
  assertModule(ctx, "certificates");
  return ctxTx(ctx, (tx) =>
    many(tx, "select id, number, title, recipient_name, issued_on, revoked_on is not null as revoked from certificates where person_id=$1 order by issued_on desc, number desc", [ctx.personId]),
  );
}

/** Choices for the issue form, within the manager's campuses. */
export async function issueOptions(ctx: WorkspaceCtx) {
  assertManager(ctx);
  const scope = campusScope(ctx, "certificates.manage");
  return ctxTx(ctx, async (tx) => ({
    templates: (await many<CertificateTemplate>(tx, `select ${TEMPLATE_COLUMNS} from certificate_templates where archived_at is null order by lower(name)`)).map((t) => {
      const used = usedPlaceholders(t.body);
      return { id: t.id, name: t.name, needsEvent: used.has("event"), needsProgramme: used.has("programme") };
    }),
    sections: await many<{ id: string; name: string; campus_name: string }>(
      tx,
      `select s.id, s.name, c.name as campus_name from sections s join campuses c on c.id=s.campus_id
        where s.archived_at is null and ($1::uuid[] is null or s.campus_id = any($1::uuid[])) order by s.name`,
      [scope],
    ),
    events: moduleEnabled(ctx, "events")
      ? await many<{ id: string; title: string; start_date: string; came: number }>(
          tx,
          `select e.id, e.title, e.start_date, (select count(*)::int from event_registrations r where r.event_id=e.id and r.attended) as came
             from events e where e.status='published' and e.start_date <= $2 and ($1::uuid[] is null or e.campus_id = any($1::uuid[])) order by e.start_date desc, e.title limit 200`,
          [scope, ctx.today],
        )
      : [],
    programmes: await many<{ id: string; name: string }>(tx, "select id, name from programs where archived_at is null order by name"),
  }));
}

export async function listProgrammes(ctx: WorkspaceCtx): Promise<{ id: string; name: string }[]> {
  assertManager(ctx);
  return ctxTx(ctx, (tx) => many<{ id: string; name: string }>(tx, "select id, name from programs where archived_at is null order by name"));
}

// ───────────── Public check ─────────────

export interface PublicCertificate {
  institution: string;
  heading: string;
  recipient: string;
  number: string;
  issued_on: string;
  valid: boolean;
}

/** Codes are typed from paper: spaces, hyphens, case and look-alike letters don't matter. */
export function normalizeCode(raw: string): string | null {
  const c = raw.slice(0, 80).toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{20}$/.test(c) ? c : null;
}

/**
 * Public check by exact code, no sign-in. null means "can't be confirmed" and is the same answer for
 * an unknown or malformed code, a suspended institution and a switched-off module.
 */
export async function checkCertificate(rawCode: string, ip: string): Promise<PublicCertificate | null> {
  await rateLimit(`certificate:${ip}`, 30, 600);
  const code = normalizeCode(rawCode);
  if (!code) return null;
  const [r] = await systemQuery<PublicCertificate>(
    `select c.institution_name as institution, c.title as heading, c.recipient_name as recipient, c.number, c.issued_on, c.revoked_on is null as valid
       from certificates c join institutions i on i.id=c.institution_id
      where c.verify_code=$1 and i.status='active' and (i.modules->>'certificates') is distinct from 'false'`,
    [code],
  );
  return r ?? null;
}

