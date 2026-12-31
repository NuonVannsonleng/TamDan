// A copy of somebody's data, erasing somebody who has left, and deleting one's own account.
import { beforeAll, describe, expect, it } from "vitest";
import { codeOf, demoCtx, seeded } from "./acceptance/helpers";
import { makeUser, makeInstitution, ctxFor } from "./helpers";
import { systemQuery } from "@/server/db";
import type { WorkspaceCtx } from "@/server/access/context";
import { NOT_ABOUT_THEM, PROFILES, RULES } from "@/server/personal-data-rules";
import { asHtml, asJson } from "@/server/personal-data-file";
import { copyOfPerson, ERASED_NAME, erasePerson, personalDataState } from "@/server/services/personal-data";
import { copyOfAccount, deleteAccount, deleteBlockers } from "@/server/services/account-data";
import { createSession, signIn, userForSessionToken } from "@/server/services/accounts";
import { createStudent, enroll, updateStudent } from "@/server/services/students";
import { createInvitation } from "@/server/services/invitations";

let owner: WorkspaceCtx, director: WorkspaceCtx, lotus: WorkspaceCtx;
type Who = { id: string; user_id: string; display_name: string; email: string | null; phone: string | null };
const personOf = async (login: string) =>
  (await systemQuery<Who>("select p.id, p.user_id, p.display_name, p.email, p.phone from people p join users u on u.id=p.user_id where u.email=$1 and p.institution_id=$2", [`${login}@demo.tamdan.test`, owner.institution.id]))[0];

/** Every text in every table that contains `word`, as "table.column". */
async function whereIs(word: string): Promise<string[]> {
  const cols = await systemQuery<{ t: string; c: string }>("select table_name as t, column_name as c from information_schema.columns where table_schema='public' and data_type in ('text','jsonb')");
  const found: string[] = [];
  for (const [t, list] of Map.groupBy(cols, (x) => x.t)) {
    const [r] = await systemQuery<Record<string, boolean>>(`select ${list.map((x) => `coalesce(bool_or(strpos(lower("${x.c}"::text), lower($1)) > 0), false) as "${x.c}"`).join(", ")} from "${t}"`, [word]);
    found.push(...Object.keys(r).filter((c) => r[c]).map((c) => `${t}.${c}`));
  }
  return found.sort();
}
/** Documents that stay as they were issued. */
const ISSUED = /^(invoices|payments|payroll_lines|certificates|online_payments)\./;

beforeAll(async () => {
  await seeded();
  [owner, director] = await Promise.all(["owner", "director"].map((l) => demoCtx(`sunrise.${l}`, "sunrise-demo")));
  lotus = await demoCtx("lotus.owner", "lotus-demo");
});

describe("the list of rules", () => {
  it("covers every reference to a person, so new tables can't be forgotten", async () => {
    const refs = await systemQuery<{ t: string; c: string }>(
      `select c.relname as t, a.attname as c from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_attribute a on a.attrelid=k.conrelid and a.attnum = k.conkey[array_length(k.conkey, 1)]
        where k.contype='f' and k.confrelid in ('people'::regclass, 'student_profiles'::regclass, 'employee_profiles'::regclass)`,
    );
    const known = new Map(RULES.map((r) => [r.table, r.where]));
    const missing = refs.filter(({ t, c }) => !PROFILES.includes(t) && !known.get(t)?.includes(c) && !NOT_ABOUT_THEM.includes(`${t}.${c}`));
    expect(missing).toEqual([]);
  });

  it("only empties columns that may be empty", async () => {
    const cols = await systemQuery<{ k: string; free: boolean }>("select table_name||'.'||column_name as k, is_nullable='YES' as free from information_schema.columns where table_schema='public'");
    const free = new Map(cols.map((c) => [c.k, c.free]));
    for (const r of RULES) {
      for (const c of r.clear ?? []) expect(free.get(`${r.table}.${c}`), `${r.table}.${c}`).toBe(true);
      for (const c of r.dash ?? []) expect(free.get(`${r.table}.${c}`), `${r.table}.${c}`).toBe(false);
    }
  });
});

describe("a copy of a person's data", () => {
  it("holds their records and is for owners only", async () => {
    const s = await personOf("sunrise.student");
    await systemQuery(
      `with d as (insert into class_sessions (institution_id, section_id, date, start_time, end_time) select e.institution_id, e.section_id, '2026-10-05', '05:00', '06:00' from enrollments e where e.person_id=$1 limit 1 returning id, institution_id),
            r as (insert into attendance_registers (institution_id, session_id, status) select institution_id, id, 'submitted' from d returning id, institution_id)
       insert into attendance_entries (institution_id, register_id, person_id, status) select institution_id, id, $1, 'late' from r`,
      [s.id],
    );
    const c = await copyOfPerson(owner, s.id);
    const titles = c.sections.map((x) => x.title);
    for (const t of ["people", "student_profiles", "enrollments", "attendance_entries", "assessment_results", "guardian_links", "invoices"]) expect(titles, t).toContain(t);
    expect(c.sections.find((x) => x.title === "attendance_entries")!.rows).toContainEqual(expect.objectContaining({ date: "2026-10-05", class: "Grade 7A", status: "late" }));
    expect(await codeOf(copyOfPerson(director, s.id))).toBe("forbidden");
    expect(await codeOf(copyOfPerson(lotus, s.id))).toBe("not_found");
    expect(await codeOf(copyOfPerson(owner, "nonsense"))).toBe("not_found");
    expect(await systemQuery("select 1 from audit_events where action='person.data_downloaded' and target_id=$1", [s.id])).toHaveLength(1);
  });

  it("never carries secrets, or hints at confidential help requests", async () => {
    const people = await systemQuery<{ id: string }>("select id from people where institution_id=$1", [owner.institution.id]);
    const asked = await systemQuery<{ subject: string }>("select r.subject from help_requests r join help_topics t on t.id=r.topic_id where r.institution_id=$1 and t.confidential", [owner.institution.id]);
    const open = await systemQuery<{ subject: string }>("select r.subject from help_requests r join help_topics t on t.id=r.topic_id where r.institution_id=$1 and not t.confidential", [owner.institution.id]);
    const notes = await systemQuery<{ body: string }>("select body from help_messages where internal and institution_id=$1", [owner.institution.id]);
    expect(asked.length).toBeGreaterThan(0);
    let all = "";
    for (const p of people) all += asJson({ ...(await copyOfPerson(owner, p.id)), holder: "x", madeAt: new Date(), notes: [] });
    for (const r of asked) expect(all).not.toContain(r.subject);
    for (const r of notes) expect(all).not.toContain(r.body);
    for (const r of open) expect(all).toContain(r.subject);
    expect(all).not.toMatch(/token|hash|secret|password/i);
  });

  it("becomes a page in which nothing a person typed can run", () => {
    const html = asHtml({ name: "<script>x</script>", holder: "A & B", madeAt: new Date(0), notes: [], sections: [{ title: "invoices", rows: [{ total_minor: 1250, currency: "USD", note: "<img src=x onerror=alert(1)>", empty: null }] }] }, "en");
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain("12.50 USD");
    expect(html).not.toContain("Empty");
  });
});

describe("erasing a person", () => {
  it("waits until they have left, and asks for the name", async () => {
    const [s, dara] = [await personOf("sunrise.student"), await personOf("dara")];
    expect((await personalDataState(owner, s.id)).blockers).toEqual(["privacy.blocker.activeStudent"]);
    expect((await personalDataState(owner, dara.id)).blockers).toEqual(["privacy.blocker.activeEmployee", "privacy.blocker.roles"]);
    expect((await personalDataState(owner, owner.personId)).blockers).toContain("privacy.blocker.yourself");
    const go = (ctx: WorkspaceCtx, typedName: string, understood = true) => erasePerson(ctx, { personId: s.id, typedName, understood });
    await expect(go(owner, s.display_name)).rejects.toMatchObject({ messageKey: "privacy.blocker.activeStudent" });
    await systemQuery("update student_profiles set status='withdrawn' where person_id=$1", [s.id]);
    await expect(go(owner, "Somebody Else")).rejects.toMatchObject({ fields: { typedName: "privacy.erase.wrongName" } });
    await expect(go(owner, s.display_name, false)).rejects.toMatchObject({ code: "validation" });
    expect(await codeOf(go(director, s.display_name))).toBe("forbidden");
    expect(await codeOf(go(lotus, s.display_name))).toBe("not_found");
  });

  it("removes every trace of a learner except issued documents, and keeps the totals", async () => {
    const s = await personOf("sunrise.student");
    await systemQuery("update student_profiles set emergency_contact_name='Aunt Unusual', emergency_contact_phone='+85512999888' where person_id=$1", [s.id]);
    await systemQuery("update people set display_name='Zephyrine Quill', local_name='ហ្សេហ្វីរីន', phone='+85512777666', email='zephyrine@example.test' where id=$1", [s.id]);
    await systemQuery("update attendance_entries set note='Zephyrine Quill was ill' where person_id=$1", [s.id]);
    const [{ n: number }] = await systemQuery<{ n: string }>("select student_number as n from student_profiles where person_id=$1", [s.id]);
    await systemQuery("insert into import_jobs (institution_id, kind, status, mapping, rows, created_by) values ($1,'students','committed','{}',$2,$3)", [owner.institution.id, JSON.stringify([{ name: "Zephyrine Quill" }]), owner.user.id]);
    const totals = () => systemQuery("select status, count(*)::int as n from attendance_entries group by 1 order by 1");
    const invoices = () => systemQuery("select count(*)::int as n, sum(total_minor)::int as sum from invoices");
    const before = [await totals(), await invoices()];
    const others = await systemQuery("select count(*)::int as n from people where erased_at is null");
    const state = await personalDataState(owner, s.id);

    const r = await erasePerson(owner, { personId: s.id, typedName: " zephyrine  QUILL ", understood: true });
    expect(r.guardians).toBe(state.guardians.length);
    for (const word of ["Zephyrine", "ហ្សេហ្វីរីន", "+85512777666", "Aunt Unusual", "+85512999888"]) expect((await whereIs(word)).filter((x) => !ISSUED.test(x)), word).toEqual([]);
    expect(await systemQuery("select 1 from student_profiles where student_number=$1 and institution_id=$2", [number, owner.institution.id])).toEqual([]);
    expect([await totals(), await invoices()]).toEqual(before);
    const left = await systemQuery<{ n: number }>("select count(*)::int as n from people where erased_at is null");
    expect(left[0].n).toBe((others[0] as { n: number }).n - 1 - state.guardians.length);
    // Their account still exists, but opens nothing here.
    await expect(demoCtx("sunrise.student", "sunrise-demo")).rejects.toBeTruthy();
    expect((await personalDataState(owner, s.id)).erased).toBe(true);
    await expect(erasePerson(owner, { personId: s.id, typedName: ERASED_NAME, understood: true })).rejects.toMatchObject({ messageKey: "privacy.erase.already" });
  });

  it("stays erased: no screen brings the record back", async () => {
    const [p] = await systemQuery<{ id: string }>("select id from people where erased_at is not null and id in (select person_id from student_profiles) limit 1");
    const [sec] = await systemQuery<{ id: string; campus_id: string }>("select id, campus_id from sections where institution_id=$1 and kind='homeroom' limit 1", [owner.institution.id]);
    await expect(updateStudent(owner, p.id, { studentNumber: "S-NEW", displayName: "Back Again", campusId: sec.campus_id })).rejects.toMatchObject({ messageKey: "privacy.erase.already" });
    await expect(enroll(owner, { personId: p.id, sectionId: sec.id, startDate: owner.today })).rejects.toBeTruthy();
    await expect(createInvitation(owner, { email: "back@example.test", role: "student", personId: p.id })).rejects.toBeTruthy();
  });

  it("erases a guardian only when no other learner needs them", async () => {
    const [sec] = await systemQuery<{ campus_id: string }>("select campus_id from sections where institution_id=$1 limit 1", [owner.institution.id]);
    const [a, b] = await Promise.all(["Child One", "Child Two"].map((displayName, i) => createStudent(owner, { studentNumber: `GD-${i}`, displayName, campusId: sec.campus_id })));
    const { addGuardianLink } = await import("@/server/services/students");
    const both = await addGuardianLink(owner, { studentPersonId: a.personId, name: "Parent Both", email: "both@example.test", relationship: "mother" });
    await addGuardianLink(owner, { studentPersonId: b.personId, guardianPersonId: both.guardianPersonId, relationship: "mother" });
    await addGuardianLink(owner, { studentPersonId: a.personId, name: "Parent Single", email: "single@example.test", relationship: "father" });
    expect((await personalDataState(owner, a.personId)).guardians.map((g) => g.name)).toEqual(["Parent Single"]);
    expect((await personalDataState(owner, both.guardianPersonId)).blockers).toEqual(["privacy.blocker.guardian"]);
    await systemQuery("update student_profiles set status='graduated' where person_id=$1", [a.personId]);
    await erasePerson(owner, { personId: a.personId, typedName: "Child One", understood: true });
    expect(await whereIs("Parent Single")).toEqual([]);
    expect(await whereIs("Parent Both")).toEqual(["people.display_name"]);
  });

  it("removes an employee who has left, and leaves payroll and their own account alone", async () => {
    const e = await personOf("dara");
    await systemQuery("update employee_profiles set status='offboarded' where person_id=$1", [e.id]);
    await systemQuery("update memberships set status='ended', ended_at=now() where person_id=$1", [e.id]);
    await systemQuery("insert into employee_hr_records (institution_id, person_id, private_notes) values ($1,$2,'Very private') on conflict (institution_id, person_id) do update set private_notes='Very private'", [owner.institution.id, e.id]);
    await erasePerson(owner, { personId: e.id, typedName: e.display_name, understood: true });
    expect((await whereIs(e.display_name)).filter((x) => !ISSUED.test(x))).toEqual(["people.display_name", "users.display_name"]);
    // The other record is at another institution where they also work. That one isn't this owner's to erase.
    expect(await systemQuery("select 1 from people where display_name=$1 and institution_id=$2", [e.display_name, owner.institution.id])).toEqual([]);
    expect(await whereIs("Very private")).toEqual([]);
  });

  it("works in a read-only workspace", async () => {
    const o = await makeUser("Late Payer");
    await makeInstitution(o, "late-payer");
    let ctx = await ctxFor(o, "late-payer");
    const { listCampuses } = await import("@/server/services/campuses");
    const s = await createStudent(ctx, { studentNumber: "L-1", displayName: "Left Long Ago", campusId: (await listCampuses(ctx))[0].id });
    await systemQuery("update student_profiles set status='withdrawn' where person_id=$1", [s.personId]);
    await systemQuery("alter table subscription_periods disable trigger keep_issued");
    await systemQuery("update subscription_periods set starts_on = starts_on - 400, ends_on = ends_on - 400 where institution_id=$1", [ctx.institution.id]);
    await systemQuery("alter table subscription_periods enable trigger keep_issued");
    ctx = await ctxFor(o, "late-payer");
    await expect(createStudent(ctx, { studentNumber: "L-2", displayName: "No", campusId: (await listCampuses(ctx))[0].id })).rejects.toMatchObject({ messageKey: "error.planReadOnly" });
    await erasePerson(ctx, { personId: s.personId, typedName: "Left Long Ago", understood: true });
    expect(await whereIs("Left Long Ago")).toEqual([]);
  });
});

describe("one's own account", () => {
  it("gives a copy and refuses to leave an institution without an owner", async () => {
    const u = await makeUser("Solo Owner", "solo@example.test");
    await makeInstitution(u, "solo-school");
    const c = await copyOfAccount(u.id);
    expect(c.sections.find((s) => s.title === "workspaces")!.rows).toMatchObject([{ status: "active", roles: "owner" }]);
    expect(JSON.stringify(c)).not.toMatch(/scrypt|token/i);
    expect(await deleteBlockers(u.id)).toMatchObject([{ key: "privacy.account.lastOwner" }]);
    await expect(deleteAccount(u.id, { password: "correct-horse-1", code: "" })).rejects.toBeTruthy();
  });

  it("deletes the account, ends every session, and leaves the school's record", async () => {
    const [{ id }] = await systemQuery<{ id: string }>("select id from users where email='mekong.student@demo.tamdan.test'");
    const token = await createSession(id, "test");
    const pw = "Quiet-Lantern-42";
    const { hashPassword } = await import("@/server/auth/password");
    await systemQuery("update users set password_hash=$2 where id=$1", [id, await hashPassword(pw)]);
    await expect(deleteAccount(id, { password: "wrong-password", code: "" })).rejects.toMatchObject({ fields: { password: "twoStep.error.password" } });
    expect(await userForSessionToken(token)).toBeTruthy();
    const [p] = await systemQuery<{ id: string; display_name: string }>("select id, display_name from people where user_id=$1", [id]);
    await deleteAccount(id, { password: pw, code: "" });
    expect(await userForSessionToken(token)).toBeNull();
    expect(await whereIs("mekong.student@demo.tamdan.test")).toEqual((await systemQuery("select 1 from people where email='mekong.student@demo.tamdan.test'")).length ? ["people.email"] : []);
    await expect(signIn({ email: "mekong.student@demo.tamdan.test", password: pw })).rejects.toBeTruthy();
    expect(await systemQuery("select display_name, user_id from people where id=$1", [p.id])).toEqual([{ display_name: p.display_name, user_id: null }]);
  });

  it("stays closed on the demo site and for the platform operator", async () => {
    const [op] = await systemQuery<{ id: string }>("select id from users where is_platform_operator limit 1");
    expect(await deleteBlockers(op.id)).toEqual([{ key: "privacy.account.operator" }]);
    process.env.TAMDAN_DEMO_SITE = "1";
    expect(await deleteBlockers(owner.user.id)).toEqual([{ key: "privacy.account.demo" }]);
    delete process.env.TAMDAN_DEMO_SITE;
  });
});
