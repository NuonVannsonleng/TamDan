// Certificates: templates, previewed and idempotent issuing, revoke and reissue, and the public check.
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createProgram, createSection } from "@/server/services/academics";
import { createStudent, enroll, addGuardianLink } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { listCampuses, addCampus } from "@/server/services/campuses";
import { createEvent, listEvents, listParticipants, markEventAttendance, publishEvent, registerPerson } from "@/server/services/events";
import {
  archiveTemplate,
  checkCertificate,
  getCertificate,
  getTemplate,
  issueCertificates,
  issueOptions,
  listCertificates,
  listMyCertificates,
  listTemplates,
  normalizeCode,
  previewIssue,
  previewReissue,
  reissueCertificate,
  revokeCertificate,
  saveTemplate,
} from "@/server/services/certificates";
import { seedEvents } from "@/server/dev/seed-events";
import { seedCertificates } from "@/server/dev/seed-certificates";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const TODAY = "2026-12-21";
let o: WorkspaceCtx;
let b: WorkspaceCtx;
let registrar: WorkspaceCtx; // also an employee and the guardian of Ana
let north: WorkspaceCtx;
let campus1: string, campus2: string, sec7A: string, secN: string, programId: string;
let eventId: string, merit: string, attend: string, course: string;
const u: Record<string, UserRow> = {};
const p: Record<string, string> = {};
const ip = () => `ip-${randomUUID()}`;

async function join(name: string, email: string, role: string, personId: string | null, campusId: string | null = null) {
  const inv = await createInvitation(o, { email, role, personId, campusId });
  const user = u[email] ?? (u[email] = await makeUser(name, email));
  await acceptInvitation(user, tokenOf(inv.link));
  return user;
}
const tpl = (name: string, body: string, over: Record<string, unknown> = {}) => ({
  requestKey: randomUUID(),
  name,
  title: "Certificate of participation",
  body,
  signatoryName: "Sample Principal",
  signatoryTitle: "Principal",
  language: "en",
  ...over,
});
/** Preview, then issue to everyone who is ready (or to `ids`). */
async function issue(ctx: WorkspaceCtx, target: Record<string, unknown>, ids?: string[], requestKey: string = randomUUID()) {
  const pre = await previewIssue(ctx, target);
  return issueCertificates(ctx, { ...target, personIds: ids ?? pre.rows.filter((r) => r.state === "ready").map((r) => r.person_id), fingerprint: pre.fingerprint, requestKey });
}
const toPerson = (templateId: string, personId: string, over: Record<string, unknown> = {}) => ({ templateId, target: "person", personId, ...over });

beforeAll(async () => {
  await freshDb();
  const owner = await makeUser("Owner Cert");
  const ownerB = await makeUser("Owner Else");
  await makeInstitution(owner, "cert", "school", "Lotus Test School");
  await makeInstitution(ownerB, "cert-other");
  await systemQuery(`update institutions set modules = modules || '{"events": true, "certificates": true}'::jsonb`);
  o = await ctxFor(owner, "cert", TODAY);
  b = await ctxFor(ownerB, "cert-other", TODAY);
  campus1 = (await listCampuses(o))[0].id;
  await addCampus(o, "North campus");
  campus2 = (await listCampuses(o)).find((c) => c.name === "North campus")!.id;
  programId = (await createProgram(o, { name: "Grade 7", kind: "grade" }))!.id;
  sec7A = (await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: campus1, programId })).id;
  secN = (await createSection(o, { name: "North 1", kind: "homeroom", campusId: campus2 })).id;
  for (const [i, [key, name, campus, section]] of (
    [
      ["ana", "Ana One", campus1, sec7A],
      ["ben", "Ben Two", campus1, sec7A],
      ["cam", "Cam {number} Three", campus1, sec7A],
      ["nia", "Nia North", campus2, secN],
    ] as const
  ).entries()) {
    p[key] = (await createStudent(o, { studentNumber: `S-${i + 1}`, displayName: name, localName: key === "ana" ? "អាណា" : "", campusId: campus, birthDate: "2014-03-01" })).personId;
    await enroll(o, { personId: p[key], sectionId: section, startDate: "2026-09-01" });
  }
  u.ben = await join("Ben Two", "ben@example.test", "student", p.ben);
  p.reg = (await createEmployee(o, { employeeNumber: "E-1", displayName: "Rae Registrar", jobTitle: "Registrar", campusIds: [campus1], email: "", startDate: "2026-01-01" })).personId;
  await join("Rae Registrar", "rae@example.test", "registrar", p.reg);
  await addGuardianLink(o, { studentPersonId: p.ana, guardianPersonId: p.reg });
  const g = await addGuardianLink(o, { studentPersonId: p.ben, name: "Gia Guardian", email: "gia@example.test" });
  await join("Gia Guardian", "gia@example.test", "guardian", g.guardianPersonId);
  registrar = await ctxFor(u["rae@example.test"], "cert", TODAY);
  await join("Norin North", "norin@example.test", "registrar", null, campus2);
  north = await ctxFor(u["norin@example.test"], "cert", TODAY);

  merit = (await saveTemplate(o, tpl("Merit", "{name} did good work. No. {number}, {date}."))).id;
  attend = (await saveTemplate(o, tpl("Attendance", "{name} took part in {event} on {date}. {number}"))).id;
  course = (await saveTemplate(o, tpl("Course", "{name} completed {programme}."))).id;
  eventId = (
    await createEvent(o, { requestKey: randomUUID(), title: "Science day", startDate: TODAY, audience: { campusIds: [], sectionIds: [], roles: [] }, registration: "open" })
  ).id;
  await publishEvent(o, { eventId, version: 1 });
  for (const k of ["ana", "ben", "cam", "reg"]) await registerPerson(o, { eventId, personId: p[k] });
  const rows = (await listParticipants(o, eventId)).rows;
  await markEventAttendance(o, { eventId, marks: rows.map((r) => ({ registrationId: r.id, attended: r.display_name !== "Ben Two" })) });
});

describe("templates", () => {
  it("refuse unknown placeholders and stray braces", async () => {
    for (const body of ["Dear {nme}", "Dear {Name}", "Dear {name", "Dear name}", "{ name }", "{{name}}"]) {
      const e = (await expectCode(saveTemplate(o, tpl("Bad", body)), "validation")) as { fields: Record<string, string> };
      expect(e.fields, body).toEqual({ body: "certificates.error.unknownPlaceholder" });
    }
    await expectCode(saveTemplate(o, tpl("Bad", "ok", { title: "For {name}" })), "validation");
  });
  it("are saved once per opened form, with unique names", async () => {
    const input = tpl("Twice", "Hello {name}");
    const first = await saveTemplate(o, input);
    expect(await saveTemplate(o, input)).toEqual(first);
    await expectCode(saveTemplate(o, { ...input, body: "Changed {name}" }), "conflict");
    await expectCode(saveTemplate(o, tpl("twice", "Hello {name}")), "validation");
    await archiveTemplate(o, first.id, true);
    await expectCode(previewIssue(o, toPerson(first.id, p.ben)), "conflict");
    expect((await issueOptions(o)).templates.map((t) => t.name)).toEqual(["Attendance", "Course", "Merit"]);
  });
});

describe("issuing", () => {
  it("previews the exact wording, then issues it with a number", async () => {
    const pre = await previewIssue(o, toPerson(merit, p.cam));
    expect(pre.rows).toHaveLength(1);
    // A name that contains a placeholder is printed as it is.
    expect(pre.rows[0].body).toBe("Cam {number} Three did good work. No. CERT-••••••, 21 December 2026.");
    expect((await listCertificates(o)).total).toBe(0);
    const res = await issue(o, toPerson(merit, p.cam));
    expect(res.issued[0].number).toBe("CERT-000001");
    const c = await getCertificate(o, res.issued[0].id);
    expect(c.body).toBe("Cam {number} Three did good work. No. CERT-000001, 21 December 2026.");
    expect(c).toMatchObject({ recipient_name: "Cam {number} Three", issued_on: TODAY, revoked: false, signatory_name: "Sample Principal" });
  });

  it("refuses a gap where the event or programme should be", async () => {
    expect(await expectCode(previewIssue(o, toPerson(attend, p.ben)), "validation")).toMatchObject({ messageKey: "certificates.error.eventMissing", fields: { eventId: "certificates.error.eventMissing" } });
    expect(await expectCode(previewIssue(o, toPerson(course, p.ben)), "validation")).toMatchObject({ messageKey: "certificates.error.programmeMissing" });
    expect((await previewIssue(o, toPerson(course, p.ben, { programId }))).rows[0].body).toBe("Ben Two completed Grade 7.");
  });

  it("the same request key returns the same result; other input with it is a conflict", async () => {
    const target = { templateId: course, target: "section", sectionId: sec7A }; // the class's own programme
    const pre = await previewIssue(o, target);
    expect(pre.rows.map((r) => r.name)).toEqual(["Ana One", "Ben Two", "Cam {number} Three"]);
    const input = { ...target, personIds: [p.ana, p.ben], fingerprint: pre.fingerprint, requestKey: randomUUID() };
    const [first, second] = await Promise.all([issueCertificates(o, input), issueCertificates(o, input)]);
    expect(first.issued).toHaveLength(2);
    expect(second).toEqual(first);
    expect(await issueCertificates(o, input)).toEqual(first);
    expect((await listCertificates(o, { templateId: course })).total).toBe(2);
    await expectCode(issueCertificates(o, { ...input, personIds: [p.cam] }), "conflict");
    await expectCode(issueCertificates(o, { ...input, requestKey: randomUUID(), personIds: [p.nia] }), "conflict"); // not on the list
  });

  it("issues only what was previewed: a template edited in between needs a new preview", async () => {
    const pre = await previewIssue(o, toPerson(merit, p.nia));
    const t = await getTemplate(o, merit);
    const save = (body: string) => saveTemplate(o, { templateId: merit, name: t.name, title: t.title, body, signatoryName: t.signatory_name, signatoryTitle: t.signatory_title, language: t.language });
    await save("{name} did excellent work.");
    await expectCode(issueCertificates(o, { ...toPerson(merit, p.nia), personIds: [p.nia], fingerprint: pre.fingerprint, requestKey: randomUUID() }), "conflict");
    const [old] = (await listCertificates(o, { q: "Cam" })).rows;
    expect((await getCertificate(o, old.id)).body).toContain("did good work"); // already issued: frozen
    await save(t.body);
  });

  it("goes to those who attended, and skips who already has one for that event", async () => {
    const target = { templateId: attend, target: "event", eventId };
    const pre = await previewIssue(o, target);
    expect(pre.rows.map((r) => r.name)).toEqual(["Ana One", "Cam {number} Three", "Rae Registrar"]); // Ben did not come
    expect((await issue(o, target, [p.cam])).issued).toHaveLength(1);
    const again = await previewIssue(o, target);
    expect(again.rows.map((r) => r.state)).toEqual(["ready", "duplicate", "ready"]);
    const res = await issue(o, target, [p.ana, p.cam, p.reg]);
    expect(res.issued.map((r) => r.person_id)).toEqual([p.ana, p.reg]);
    expect(res.skipped).toEqual([{ person_id: p.cam, name: "Cam {number} Three", reason: "duplicate" }]);
    expect((await getCertificate(o, res.issued[0].id)).body).toMatch(/^Ana One took part in Science day on 21 December 2026\. CERT-\d{6}$/);
    expect((await issue(o, toPerson(attend, p.cam, { eventId }), [p.cam])).skipped).toHaveLength(1);
  });

  it("nobody issues to themselves or to a learner they are guardian of", async () => {
    await expectCode(issue(registrar, toPerson(merit, p.reg), [p.reg]), "forbidden");
    await expectCode(issue(registrar, toPerson(merit, p.ana), [p.ana]), "forbidden");
    const target = { templateId: merit, target: "event", eventId };
    expect((await previewIssue(registrar, target)).rows.map((r) => r.state)).toEqual(["guardian", "ready", "self"]);
    const res = await issue(registrar, target, [p.ana, p.cam, p.reg]);
    expect(res.issued.map((r) => r.person_id)).toEqual([p.cam]);
    expect(res.skipped.map((r) => r.reason)).toEqual(["guardian", "self"]);
  });

  it("uses the Khmer name and date on a Khmer certificate", async () => {
    const km = (await saveTemplate(o, tpl("Khmer", "{name} {date}", { language: "km" }))).id;
    const [row] = (await previewIssue(o, toPerson(km, p.ana))).rows;
    expect(row.name).toBe("អាណា");
    expect(row.body).toMatch(/^អាណា .*ធ្នូ/);
  });
});

describe("revoke and reissue", () => {
  it("revoking needs a reason, and only then can one linked replacement be issued", async () => {
    const { issued } = await issue(o, toPerson(attend, p.nia, { eventId }));
    const old = await getCertificate(o, issued[0].id);
    const again = { certificateId: old.id };
    await expectCode(previewReissue(o, again), "conflict"); // revoke first
    await expectCode(revokeCertificate(o, { certificateId: old.id, reason: "" }), "validation");
    await revokeCertificate(o, { certificateId: old.id, reason: "Name misspelt" });
    await revokeCertificate(o, { certificateId: old.id, reason: "Name misspelt" });
    await expectCode(revokeCertificate(o, { certificateId: old.id, reason: "Another reason" }), "conflict");
    await systemQuery("update people set display_name='Nia Northwood' where id=$1", [p.nia]);
    const pre = await previewReissue(o, again);
    expect(pre.rows[0].name).toBe("Nia Northwood");
    const input = { ...again, fingerprint: pre.fingerprint, requestKey: randomUUID() };
    const made = await reissueCertificate(o, input);
    expect(await reissueCertificate(o, input)).toEqual(made);
    await expectCode(reissueCertificate(o, { ...input, requestKey: randomUUID() }), "conflict");
    const next = await getCertificate(o, made.id);
    expect(next.manage).toMatchObject({ replaces: { id: old.id, number: old.number }, event_title: "Science day" });
    expect(next.verify_code).not.toBe(old.verify_code);
    const before = await getCertificate(o, old.id);
    expect(before).toMatchObject({ body: old.body, recipient_name: "Nia North", revoked: true });
    expect(before.manage).toMatchObject({ revoke_reason: "Name misspelt", replaced_by: { id: made.id } });
    expect((await listCertificates(o, { state: "revoked" })).rows.map((r) => r.number)).toEqual([old.number]);
  });

  it("the issuer can't revoke their own or reissue for their own learner", async () => {
    const all = (await listCertificates(o, { templateId: attend })).rows;
    const own = all.find((r) => r.recipient_name === "Rae Registrar")!;
    const ward = all.find((r) => r.recipient_name === "Ana One")!;
    await expectCode(revokeCertificate(registrar, { certificateId: own.id, reason: "x" }), "forbidden");
    await revokeCertificate(registrar, { certificateId: ward.id, reason: "Lost" });
    await expectCode(previewReissue(registrar, { certificateId: ward.id }), "forbidden");
  });

  it("a programme has to be chosen again, because it is only stored in the wording", async () => {
    const [c] = (await listCertificates(o, { templateId: course, q: "Ana" })).rows;
    await revokeCertificate(o, { certificateId: c.id, reason: "Lost" });
    await expectCode(previewReissue(o, { certificateId: c.id }), "validation");
    expect((await previewReissue(o, { certificateId: c.id, programId })).rows[0].body).toBe("Ana One completed Grade 7.");
  });
});

describe("holders, guardians and the public", () => {
  it("holders see their own, revoked ones without the reason; guardians see nothing", async () => {
    const ben = await ctxFor(u.ben, "cert", TODAY);
    const gia = await ctxFor(u["gia@example.test"], "cert", TODAY);
    const mine = await listMyCertificates(ben);
    expect(mine.map((c) => c.recipient_name)).toEqual(["Ben Two"]);
    await revokeCertificate(o, { certificateId: mine[0].id, reason: "Secret internal reason" });
    const seen = [await listMyCertificates(ben), await getCertificate(ben, mine[0].id)];
    expect(seen[0]).toMatchObject([{ revoked: true }]);
    expect(JSON.stringify(seen)).not.toContain("Secret");
    expect(await listMyCertificates(gia)).toEqual([]);
    await expectCode(getCertificate(gia, mine[0].id), "not_found");
    const other = (await listCertificates(o, { q: "Cam" })).rows[0];
    await expectCode(getCertificate(ben, other.id), "not_found");
    for (const call of [listCertificates(ben), listTemplates(ben), previewIssue(ben, toPerson(merit, p.ben)), revokeCertificate(ben, { certificateId: other.id, reason: "x" })]) await expectCode(call, "forbidden");
  });

  it("the public check shows six facts and nothing else", async () => {
    const row = (await listCertificates(o, { state: "valid", q: "Cam", templateId: merit })).rows[0];
    const c = await getCertificate(o, row.id);
    expect(c.verify_code).toMatch(/^[0-9A-HJKMNP-TV-Z]{20}$/);
    const facts = { institution: "Lotus Test School", heading: c.title, recipient: c.recipient_name, number: c.number, issued_on: TODAY, valid: true };
    expect(await checkCertificate(c.verify_code, ip())).toEqual(facts);
    // As typed from paper.
    const typed = c.verify_code.toLowerCase().replace(/0/g, "o").replace(/1/g, "l").replace(/(.{5})(?=.)/g, "$1 - ");
    expect(await checkCertificate(typed, ip())).toEqual(facts);
    // A later change of the institution's name doesn't rewrite what was issued.
    await systemQuery("update institutions set name='Renamed School' where id=$1", [o.institution.id]);
    expect(await checkCertificate(c.verify_code, ip())).toEqual(facts);
    expect((await getCertificate(o, row.id)).institution_name).toBe("Lotus Test School");
    await systemQuery("update institutions set name='Lotus Test School' where id=$1", [o.institution.id]);
    await revokeCertificate(o, { certificateId: c.id, reason: "Internal" });
    expect(await checkCertificate(c.verify_code, ip())).toEqual({ ...facts, valid: false });
  });

  it("unknown, malformed, suspended and switched off all get the same answer", async () => {
    const row = (await listCertificates(o, { state: "valid" })).rows[0];
    const code = (await getCertificate(o, row.id)).verify_code;
    expect(await checkCertificate("0".repeat(20), ip())).toBeNull();
    for (const bad of ["", "%", "' or 1=1 --", code.slice(0, 19), `${code}0`, row.number, row.id]) expect(await checkCertificate(bad, ip()), bad).toBeNull();
    expect(normalizeCode("x".repeat(5000))).toBeNull();
    const set = (sql: string) => systemQuery(`update institutions set ${sql} where id=$1`, [o.institution.id]);
    await set("status='suspended'");
    expect(await checkCertificate(code, ip())).toBeNull();
    await set("status='active'");
    await set(`modules = modules || '{"certificates": false}'::jsonb`);
    expect(await checkCertificate(code, ip())).toBeNull();
    await set(`modules = modules || '{"certificates": true}'::jsonb`);
    expect(await checkCertificate(code, ip())).not.toBeNull();
  });

  it("guessing from one address is stopped", async () => {
    const from = ip();
    for (let i = 0; i < 30; i++) await checkCertificate("guess", from);
    await expectCode(checkCertificate("guess", from), "rate_limited");
  });
});

describe("campus scope, isolation and the module switch", () => {
  it("a campus registrar issues and sees certificates of their campus only", async () => {
    await expectCode(previewIssue(north, toPerson(merit, p.ben)), "not_found");
    await expectCode(previewIssue(north, { templateId: merit, target: "section", sectionId: sec7A }), "not_found");
    await expectCode(previewIssue(north, { templateId: attend, target: "event", eventId }), "not_found"); // whole-institution event
    const { issued } = await issue(north, { templateId: merit, target: "section", sectionId: secN });
    expect(issued).toHaveLength(1);
    const seen = (await listCertificates(north)).rows;
    expect(seen.every((r) => /^Nia/.test(r.recipient_name))).toBe(true);
    const main = (await listCertificates(o, { q: "Cam" })).rows[0];
    await expectCode(getCertificate(north, main.id), "not_found");
    await expectCode(revokeCertificate(north, { certificateId: main.id, reason: "x" }), "not_found");
    const opts = await issueOptions(north);
    expect([opts.sections.map((s) => s.name), opts.events]).toEqual([["North 1"], []]);
    await expectCode(saveTemplate(north, tpl("Theirs", "{name}")), "forbidden"); // templates are shared by all campuses
  });

  it("another institution's ids are not found", async () => {
    const mineB = (await saveTemplate(b, tpl("Merit", "{name}"))).id;
    const cert = (await listCertificates(o)).rows[0];
    for (const call of [
      getCertificate(b, cert.id),
      getTemplate(b, merit),
      saveTemplate(b, { ...tpl("X", "{name}"), templateId: merit }),
      archiveTemplate(b, merit, true),
      previewIssue(b, toPerson(merit, p.ben)),
      previewIssue(b, toPerson(mineB, p.ben)),
      previewIssue(b, { templateId: mineB, target: "section", sectionId: sec7A }),
      previewIssue(b, { templateId: mineB, target: "event", eventId }),
      revokeCertificate(b, { certificateId: cert.id, reason: "x" }),
      previewReissue(b, { certificateId: cert.id }),
    ])
      await expectCode(call, "not_found");
    expect((await listCertificates(b)).total).toBe(0);
  });

  it("switched off, it is off for the owner too", async () => {
    const off = (m: string): WorkspaceCtx => ({ ...o, institution: { ...o.institution, modules: { ...o.institution.modules, [m]: false } } });
    const x = off("certificates");
    for (const call of [
      listTemplates(x),
      getTemplate(x, merit),
      saveTemplate(x, {}),
      archiveTemplate(x, merit, true),
      previewIssue(x, {}),
      issueCertificates(x, {}),
      revokeCertificate(x, {}),
      previewReissue(x, {}),
      reissueCertificate(x, {}),
      listCertificates(x),
      getCertificate(x, merit),
      listMyCertificates(x),
      issueOptions(x),
      previewIssue(off("events"), { templateId: attend, target: "event", eventId }), // the event service is off
    ])
      await expectCode(call, "forbidden");
  });

  it("issued certificates can't be changed or deleted by workspace code", async () => {
    for (const sql of ["update certificates set body='x'", "update certificates set verify_code='x'", "delete from certificates", "delete from certificate_templates"])
      await expect(ctxTx(o, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/);
  });
});

describe("demo seed", () => {
  it("runs through the regular services with campus staff and a registrar", async () => {
    const owner = await makeUser("Owner Seed");
    await makeInstitution(owner, "cert-seed");
    await systemQuery(`update institutions set modules = modules || '{"events": true, "certificates": true}'::jsonb where slug='cert-seed'`);
    const s = await ctxFor(owner, "cert-seed", TODAY);
    const [campus] = await listCampuses(s);
    const section = await createSection(s, { name: "Grade 7A", kind: "homeroom", campusId: campus.id });
    const learnerIds: string[] = [];
    for (let i = 0; i < 12; i++) {
      const { personId } = await createStudent(s, { studentNumber: `D-${i}`, displayName: `Learner ${i} Demo`, campusId: campus.id });
      await enroll(s, { personId, sectionId: section.id, startDate: "2026-09-01" });
      learnerIds.push(personId);
    }
    const staff = await makeUser("Seed Services");
    const inv = await createInvitation(s, { email: staff.email, role: "services_officer", personId: null, campusId: campus.id });
    await acceptInvitation(staff, tokenOf(inv.link));
    const { pastEventId } = await seedEvents({ today: TODAY, manager: await ctxFor(staff, "cert-seed", TODAY), campusId: campus.id, learnerIds });
    expect((await listParticipants(s, pastEventId)).rows.map((r) => r.attended).filter(Boolean)).toHaveLength(9);
    const upcoming = (await listEvents(s)).rows;
    expect(upcoming.map((e) => [e.status, e.free_places])).toEqual([["cancelled", null], ["published", 0], ["published", null], ["published", 26]]);
    await seedCertificates({ registrar: s, pastEventId, learnerIds });
    expect((await listCertificates(s)).total).toBe(11); // nine from the event, one merit, one replacement
    expect((await listCertificates(s, { state: "revoked" })).total).toBe(2);
  });
});
