// What an institution holds about one person: a copy to hand over, and erasing it when the person has left.
//
// Rules:
//  - Owners only. Both are recorded in the audit log, without a name.
//  - Erasing needs a person who has left: a learner who isn't active, an employee who is offboarded.
//  - The row stays without a name, so class totals and money still add up. Invoices, receipts, payroll and
//    certificates stay exactly as they were issued.
//  - Works in a read-only workspace too: this is a person's right, not a feature of a plan.
import { randomBytes } from "node:crypto";
import { many, one, systemTx, type Queryable } from "../db";
import { conflict, invalid, notFound } from "../errors";
import { assertCan, type WorkspaceCtx } from "../access/context";
import { removeFiles } from "../files";
import { DOWNLOAD_ONLY, RULES } from "../personal-data-rules";
import type { Section } from "../personal-data-file";
import { audit } from "./audit";

const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
export const ERASED_NAME = "Erased person";
export const ERASED_LOCAL_NAME = "បុគ្គលដែលបានលុប";

export interface PersonalDataState {
  personId: string;
  name: string;
  localName: string | null;
  number: string | null;
  kind: "student" | "employee" | "guardian" | "other";
  erased: boolean;
  /** Why this record can't be erased yet, as message keys. */
  blockers: string[];
  /** Guardians who are here only because of this learner. They are erased together. */
  guardians: { id: string; name: string }[];
}

const GUARDIANS_TOO = `
  select distinct g.id, g.display_name as name from guardian_links l join people g on g.id=l.guardian_person_id
   where l.student_person_id=$1 and l.institution_id=$2
     and not exists (select 1 from guardian_links o where o.guardian_person_id=g.id and o.student_person_id<>$1)
     and not exists (select 1 from student_profiles s where s.person_id=g.id)
     and not exists (select 1 from employee_profiles e where e.person_id=g.id)
     and not exists (select 1 from memberships m join role_grants r on r.membership_id=m.id and r.revoked_at is null and r.role <> 'guardian' where m.person_id=g.id and m.status='active')
   order by 2`;

async function load(tx: Queryable, ctx: WorkspaceCtx, personId: unknown, lock = false): Promise<PersonalDataState & { userId: string | null }> {
  if (!isUuid(personId)) throw notFound();
  const args = [personId, ctx.institution.id];
  const p = await one<{ display_name: string; local_name: string | null; user_id: string | null; erased_at: Date | null }>(
    tx,
    `select display_name, local_name, user_id, erased_at from people where id=$1 and institution_id=$2${lock ? " for update" : ""}`,
    args,
  );
  if (!p) throw notFound();
  const s = (await one<{ student_status: string | null; student_number: string | null; employee_status: string | null; employee_number: string | null; guards: boolean; owner: boolean; member: boolean }>(
    tx,
    `select (select status from student_profiles where person_id=$1) as student_status, (select student_number from student_profiles where person_id=$1) as student_number,
            (select status from employee_profiles where person_id=$1) as employee_status, (select employee_number from employee_profiles where person_id=$1) as employee_number,
            exists (select 1 from guardian_links where guardian_person_id=$1 and revoked_at is null) as guards,
            exists (select 1 from memberships m join role_grants r on r.membership_id=m.id and r.revoked_at is null and r.role='owner' where m.person_id=$1 and m.status='active') as owner,
            exists (select 1 from memberships m join role_grants r on r.membership_id=m.id and r.revoked_at is null and r.role not in ('student','guardian') where m.person_id=$1 and m.status='active') as member
       from people where id=$1 and institution_id=$2`,
    args,
  ))!;
  const blockers: string[] = [];
  if (personId === ctx.personId) blockers.push("privacy.blocker.yourself");
  if (s.student_status === "active") blockers.push("privacy.blocker.activeStudent");
  if (s.employee_status === "active") blockers.push("privacy.blocker.activeEmployee");
  if (s.owner) blockers.push("privacy.blocker.owner");
  else if (s.member) blockers.push("privacy.blocker.roles");
  if (s.guards) blockers.push("privacy.blocker.guardian");
  return {
    personId,
    name: p.display_name,
    localName: p.local_name,
    number: s.student_number ?? s.employee_number,
    kind: s.student_status ? "student" : s.employee_status ? "employee" : s.guards ? "guardian" : "other",
    erased: !!p.erased_at,
    blockers: p.erased_at ? [] : blockers,
    guardians: p.erased_at || !s.student_status ? [] : await many<{ id: string; name: string }>(tx, GUARDIANS_TOO, args),
    userId: p.user_id,
  };
}

export async function personalDataState(ctx: WorkspaceCtx, personId: unknown): Promise<PersonalDataState> {
  assertCan(ctx, "ownership.manage");
  return systemTx(async (tx) => {
    const { userId: _, ...state } = await load(tx, ctx, personId);
    return state;
  });
}

// ───────────── The copy ─────────────

/** Never in a copy: technical values, secrets, and who on the staff did something. */
const HIDDEN = /^(id|institution_id|person_id|user_id|version|sort|position|data|file_key|qr|md5|event_id|snapshot|audience|erased_at)$|_hash$|_key$|_id$|_by$|_attempts$|lease_until|next_attempt_at|next_check_at|check_until|last_checked_at|provider_ref/;
/** Tables whose name says what an id means. */
const LABELS: Record<string, string> = {
  sections: "name", courses: "name", campuses: "name", programs: "name", academic_periods: "name", assessments: "title", competencies: "title", leave_types: "name",
  library_titles: "title", inventory_items: "name", inventory_assets: "tag", transport_routes: "name", transport_stops: "name", dormitory_rooms: "name", events: "title",
  scholarships: "name", fee_plans: "name", help_topics: "name", departments: "name", pay_components: "name", payroll_runs: "name", certificate_templates: "name", admission_cycles: "name", invoices: "number", payments: "receipt_number",
};

async function columnsOf(tx: Queryable) {
  const cols = await many<{ t: string; c: string; ref: string | null }>(
    tx,
    `select c.relname as t, a.attname as c,
            (select f.relname from pg_constraint k join pg_class f on f.oid=k.confrelid where k.conrelid=c.oid and k.contype='f' and a.attnum = k.conkey[array_length(k.conkey, 1)] limit 1) as ref
       from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
      where c.relkind='r' and c.relnamespace='public'::regnamespace order by c.relname, a.attnum`,
  );
  return Map.groupBy(cols, (x) => x.t);
}

async function readTable(tx: Queryable, cols: { c: string; ref: string | null }[], table: string, where: string, args: unknown[], show: Record<string, string> = {}) {
  const list = Object.entries(show).map(([name, sql]) => `${sql} as "${name}"`);
  for (const { c, ref } of cols) {
    if (ref && LABELS[ref] && c.endsWith("_id")) list.push(`(select x.${LABELS[ref]} from ${ref} x where x.id=t.${c}) as "${c.slice(0, -3)}"`);
    else if (!HIDDEN.test(c)) list.push(`t.${c}`);
  }
  if (!list.length) return [];
  const order = cols.some((x) => x.c === "created_at") ? " order by t.created_at" : "";
  const params = args.slice(0, Math.max(...[...where.matchAll(/\$(\d)/g)].map((m) => Number(m[1]))));
  // PostgreSQL refuses parameters it can't place, so each is mentioned once with its type.
  const known = params.map((_, i) => `$${i + 1}::uuid is not distinct from $${i + 1}::uuid`).join(" and ");
  return many<Record<string, unknown>>(tx, `select ${list.join(", ")} from ${table} t where ${known} and ${where}${order} limit 20000`, params);
}

/** Everything this institution holds about a person, ready for src/server/personal-data-file.ts. */
export async function copyOfPerson(ctx: WorkspaceCtx, personId: unknown): Promise<{ name: string; institution: string; sections: Section[] }> {
  assertCan(ctx, "ownership.manage");
  return systemTx(async (tx) => {
    const p = await load(tx, ctx, personId);
    const cols = await columnsOf(tx);
    const args = [p.personId, p.userId, ctx.institution.id];
    const sections: Section[] = [];
    for (const [table, key] of [["people", "id"], ["student_profiles", "person_id"], ["employee_profiles", "person_id"]])
      sections.push({ title: table, rows: await readTable(tx, cols.get(table)!, table, `t.${key}=$1 and t.institution_id=$3`, args) });
    for (const r of RULES) {
      if (r.skip) continue;
      const only = DOWNLOAD_ONLY[r.table] ? ` and ${DOWNLOAD_ONLY[r.table]}` : "";
      sections.push({ title: r.table, rows: await readTable(tx, cols.get(r.table)!, r.table, `t.institution_id=$3 and ${r.where}${only}`, args, r.show) });
    }
    // What was written in the requests above, without the notes staff keep among themselves.
    sections.push({
      title: "help_messages",
      rows: await many(
        tx,
        `select r.number as request, m.body, m.from_staff, m.created_at from help_messages m join help_requests r on r.id=m.request_id join help_topics x on x.id=r.topic_id
          where r.institution_id=$3 and not m.internal and not x.confidential and (r.requester_person_id=$1 or r.about_person_id=$1 or r.requester_user_id=$2) order by m.created_at`,
        args,
      ),
    });
    await audit(tx, ctx.institution.id, "person.data_downloaded", "person", p.personId, {}, ctx.user.id);
    return { name: p.name, institution: ctx.institution.name, sections: sections.filter((s) => s.rows.length) };
  });
}

// ───────────── Erasing ─────────────

async function eraseOne(tx: Queryable, institutionId: string, personId: string, userId: string | null): Promise<string[]> {
  const files: string[] = [];
  const run = async (sql: string, where: string) => {
    const params = [personId, userId, institutionId];
    const known = params.map((_, i) => `$${i + 1}::uuid is not distinct from $${i + 1}::uuid`).join(" and ");
    return (await tx.query<{ file_key?: string | null }>(`${sql} where ${known} and t.institution_id=$3 and ${where}`, params)).rows;
  };
  const before = (await one<{ email: string | null; display_name: string; numbers: string[] }>(
    tx,
    `select email, display_name, array(select student_number from student_profiles where person_id=$1 union all select employee_number from employee_profiles where person_id=$1) as numbers from people where id=$1`,
    [personId],
  ))!;
  // Imported lists hold the whole file that was uploaded. They were used, so the contents can go.
  for (const word of [...before.numbers, before.display_name, before.email].filter((w): w is string => !!w && w.length > 1))
    await tx.query("update import_jobs set rows='[]', results='[]' where institution_id=$1 and status<>'previewed' and strpos(lower(rows::text), lower($2)) > 0", [institutionId, JSON.stringify(word).slice(1, -1)]);
  // Mail that was written for them and is still stored.
  if (before.email) for (const box of ["dev_outbox", "mail_queue"]) await tx.query(`delete from ${box} where lower(to_email)=lower($1)`, [before.email]);

  for (const r of RULES) {
    if (r.table === "submission_files") {
      const w = `t.institution_id=$2 and t.submission_id in (select id from submissions where person_id=$1)`;
      files.push(...(await many<{ file_key: string | null }>(tx, `delete from submission_files t where ${w} returning t.file_key`, [personId, institutionId])).flatMap((f) => f.file_key ?? []));
    } else if (r.erase) await run(`delete from ${r.table} t`, r.where);
    else {
      const set = [...(r.clear ?? []).map((c) => `${c}=null`), ...(r.dash ?? []).map((c) => `${c}='—'`), ...Object.entries(r.replace ?? {}).map(([c, v]) => `${c}=${v}`)];
      if (set.length) await run(`update ${r.table} t set ${set.join(", ")}`, r.where);
    }
  }
  await tx.query("update staff_attendance_changes t set old_values='{}', new_values='{}' where institution_id=$2 and entry_id in (select id from staff_attendance where person_id=$1)", [personId, institutionId]);
  // Reasons typed when a status changed.
  await tx.query("update audit_events set details = details - 'reason' - 'note' where institution_id=$2 and target_id=$1", [personId, institutionId]);
  const number = `ERASED-${randomBytes(5).toString("hex").toUpperCase()}`;
  await tx.query("update student_profiles set student_number=$2, status='archived', emergency_contact_name=null, emergency_contact_phone=null where person_id=$1", [personId, number]);
  await tx.query("update employee_profiles set employee_number=$2 where person_id=$1", [personId, number]);
  await tx.query("update people set display_name=$2, local_name=$3, latin_name=null, email=null, phone=null, birth_date=null, user_id=null, erased_at=now(), updated_at=now() where id=$1", [
    personId,
    ERASED_NAME,
    ERASED_LOCAL_NAME,
  ]);
  return files;
}

/** Can't be undone. `typedName` is what the owner typed to confirm. */
export async function erasePerson(ctx: WorkspaceCtx, input: { personId: unknown; typedName: unknown; understood: boolean }): Promise<{ guardians: number }> {
  assertCan(ctx, "ownership.manage");
  const { files, guardians } = await systemTx(async (tx) => {
    const p = await load(tx, ctx, input.personId, true);
    if (p.erased) throw conflict("privacy.erase.already");
    if (p.blockers.length) throw conflict(p.blockers[0]);
    const same = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
    if (typeof input.typedName !== "string" || same(input.typedName) !== same(p.name)) throw invalid({ typedName: "privacy.erase.wrongName" });
    if (!input.understood) throw invalid({ understood: "v.required" });
    const files = [];
    // The guardians first: afterwards nothing shows any more that they belonged to this learner.
    for (const g of p.guardians) {
      const [u] = await many<{ user_id: string | null }>(tx, "select user_id from people where id=$1 for update", [g.id]);
      files.push(...(await eraseOne(tx, ctx.institution.id, g.id, u.user_id)));
      await audit(tx, ctx.institution.id, "person.erased", "person", g.id, {}, ctx.user.id);
    }
    files.push(...(await eraseOne(tx, ctx.institution.id, p.personId, p.userId)));
    await audit(tx, ctx.institution.id, "person.erased", "person", p.personId, {}, ctx.user.id);
    return { files, guardians: p.guardians.length };
  });
  await removeFiles(files);
  return { guardians };
}
