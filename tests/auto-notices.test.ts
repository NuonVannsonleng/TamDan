// Notices TamDan sends by itself: off at first, to the right people only, once, and without private details.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { addMeetingRule, assignTeacher, createSection } from "@/server/services/academics";
import { listInbox, publishAnnouncement } from "@/server/services/announcements";
import { correctEntry, getRegister, sessionsOn, submitRegister } from "@/server/services/attendance";
import { possibleNotices, setAutoNotices } from "@/server/services/auto-notices";
import { listCampuses } from "@/server/services/campuses";
import { createEmployee } from "@/server/services/employees";
import { createPlan, issueBatch, issueSingle, previewBatch, previewSingle, setPlanStatus } from "@/server/services/fees";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { deliverDue } from "@/server/services/messaging-core";
import { addGuardianLink, createStudent, enroll } from "@/server/services/students";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const DAY = "2026-12-23"; // a Wednesday
const users: Record<string, UserRow> = {};
const as = (who: string, today = DAY) => ctxFor(users[who], "auto", today);
const people: Record<string, string> = {};
type Mark = "present" | "late" | "absent" | "excused";

const set = async (...kinds: string[]) => setAutoNotices(await as("owner"), kinds);
const titles = async (who: string) => (await listInbox(await as(who))).filter((i) => i.kind === "notice").map((i) => i.title);
const sent = async () => systemQuery<{ name: string; channel: string; status: string; template_key: string }>("select u.display_name as name, d.channel, d.status, b.template_key from message_deliveries d join message_batches b on b.id=d.batch_id join users u on u.id=d.user_id order by 1, 2");
/** Submits class number `i` of the day; everyone not named is present. */
async function submit(marks: Record<string, Mark>, i = 0, day = DAY, today = DAY) {
  const t = await as("teacher", today);
  const s = (await sessionsOn(t, day, { mine: true }))[i];
  const reg = await getRegister(t, s.id);
  const input = { sessionId: s.id, baseVersion: reg.register?.version ?? 0, submitKey: randomUUID(), marks: ["ana", "ben", "adult"].map((k) => ({ personId: people[k], status: marks[k] ?? "present" })) };
  await submitRegister(t, input);
  return input;
}
async function correct(who: string, to: Mark, i = 0) {
  const o = await as("owner");
  const s = (await sessionsOn(o, DAY))[i];
  const e = (await getRegister(o, s.id)).entries.find((x) => x.person_id === people[who])!;
  await correctEntry(o, { entryId: e.entry_id, newStatus: to, reason: "Checked with the teacher" });
}

beforeAll(async () => {
  await freshDb();
  users.owner = await makeUser("Owner");
  await makeInstitution(users.owner, "auto");
  await systemQuery(`update institutions set modules = modules || '{"messaging": true, "fees": true, "attendance": true, "announcements": true}'::jsonb`);
  const early = await as("owner", "2026-12-01");
  const o = await as("owner");
  const [campus] = await listCampuses(o);
  const sec = await createSection(early, { name: "Grade 8A", kind: "homeroom", campusId: campus.id });
  for (const [a, b] of [["07:30", "08:00"], ["09:00", "09:30"]]) for (const weekday of [1, 2, 3]) await addMeetingRule(early, { sectionId: sec.id, weekday, startTime: a, endTime: b });
  const join = async (who: string, role: string, personId?: string) => {
    users[who] = await makeUser(who);
    await acceptInvitation(users[who], tokenOf((await createInvitation(await as("owner"), { email: users[who].email, role, personId })).link));
  };
  const emp = await createEmployee(o, { employeeNumber: "E-1", displayName: "teacher", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id] });
  await assignTeacher(o, { sectionId: sec.id, personId: emp.personId, startDate: "2026-09-01" });
  await join("teacher", "teacher", emp.personId);
  for (const [name, birthDate] of [["ana", "2014-01-01"], ["ben", "2014-01-01"], ["adult", "2000-01-01"]]) {
    people[name] = (await createStudent(o, { studentNumber: `S-${name}`, displayName: `Learner ${name}`, campusId: campus.id, birthDate })).personId;
    await enroll(o, { personId: people[name], sectionId: sec.id, startDate: "2026-09-01" });
  }
  await join("ana", "student", people.ana);
  // Dad may see neither attendance nor fees.
  for (const [g, of] of [["mum", "ana"], ["dad", "ana"], ["bens", "ben"], ["adults", "adult"]]) {
    const l = await addGuardianLink(o, { studentPersonId: people[of], name: g, relationship: "other", canViewAttendance: g !== "dad", canViewFees: g !== "dad" });
    await join(g, "guardian", l.guardianPersonId);
  }
});
beforeEach(async () => {
  for (const t of ["message_attempts", "message_deliveries", "message_batches", "absence_notices", "attendance_corrections", "attendance_entries", "attendance_registers", "inbox_items", "announcements", "dev_outbox"]) await systemQuery(`delete from ${t}`);
  await systemQuery("update institutions set auto_notices='{}'");
});

describe("the school's choice", () => {
  it("starts off: nothing is sent", async () => {
    await submit({ ana: "absent" });
    expect(await titles("mum")).toEqual([]);
    expect(await sent()).toEqual([]);
  });
  it("belongs to those who manage the institution, and accepts only known kinds", async () => {
    await expectCode(setAutoNotices(await as("teacher"), ["absence"]), "forbidden");
    await expectCode(set("everything"), "validation");
    await set("absence");
    expect((await as("owner")).institution.auto_notices).toEqual(["absence"]);
  });
  it("offers only what the modules allow and keeps the choice of a module that is off", async () => {
    await set("invoices", "news");
    await systemQuery(`update institutions set modules = modules || '{"messaging": false}'::jsonb`);
    try {
      expect(possibleNotices(await as("owner"))).toEqual(["absence", "invoices"]);
      await set("absence");
      expect((await as("owner")).institution.auto_notices).toEqual(["absence", "news"]);
      // Without "Email & messages" the notice is in the TamDan inbox and nowhere else.
      await submit({ ana: "absent" });
      expect(await titles("mum")).toEqual(["Marked absent"]);
      expect(await sent()).toEqual([]);
    } finally {
      await systemQuery(`update institutions set modules = modules || '{"messaging": true}'::jsonb`);
    }
  });
});

describe("absence", () => {
  beforeEach(() => set("absence"));

  it("reaches only the guardians who may see attendance", async () => {
    await submit({ ana: "absent", adult: "absent" });
    expect([await titles("mum"), await titles("dad"), await titles("bens"), await titles("ana")]).toEqual([["Marked absent"], [], [], []]);
    // An adult learner hasn't agreed that this guardian sees anything.
    expect(await titles("adults")).toEqual([]);
    expect((await sent()).filter((r) => r.name !== "mum")).toEqual([]);
  });
  it("names no learner, class or mark in any message", async () => {
    await submit({ ana: "absent", ben: "absent" });
    await deliverDue();
    const out = JSON.stringify([await systemQuery("select * from dev_outbox where channel<>'email' or subject not like '%onfirm%'"), await systemQuery("select title, body, params, link_path from announcements")]);
    expect(out).toContain("2026-12-23");
    for (const secret of ["Learner", "Grade 8A", people.ana, people.ben]) expect(out).not.toContain(secret);
  });
  it("is told once a day, and not for late, excused or a repeated submission", async () => {
    const input = await submit({ ana: "absent", ben: "excused" });
    await submitRegister(await as("teacher"), input);
    await submit({ ana: "absent", ben: "late" }, 1);
    expect([await titles("mum"), await titles("bens")]).toEqual([["Marked absent"], []]);
  });
  it("is not told for old registers", async () => {
    await submit({ ana: "absent" }, 0, "2026-12-21");
    expect(await titles("mum")).toEqual([]);
    await submit({ ana: "absent" }, 0, "2026-12-22");
    expect(await titles("mum")).toEqual(["Marked absent"]);
  });
  it("is taken back after a correction, only when no other absence is left", async () => {
    await submit({ ana: "absent" });
    await submit({ ana: "absent" }, 1);
    await correct("ana", "present");
    expect(await titles("mum")).toEqual(["Marked absent"]);
    await correct("ana", "late", 1);
    expect(await titles("mum")).toEqual(["Attendance corrected", "Marked absent"]);
    await correct("ana", "absent", 1);
    expect(await titles("mum")).toHaveLength(3);
  });
  it("a correction nobody had heard of stays quiet; a new absence is told", async () => {
    await submit({});
    await correct("ana", "late");
    await correct("ben", "absent");
    expect([await titles("mum"), await titles("bens")]).toEqual([[], ["Marked absent"]]);
    await correct("ben", "excused");
    expect(await titles("bens")).toEqual(["Marked absent"]);
  });
});

describe("invoices", () => {
  const input = () => ({ personId: people.ana, description: "School trip", currency: "USD", items: [{ label: "Trip", amount: "100", scholarshipApplies: true }], installments: [{ dueDate: "2026-12-30", percent: "100" }], awardIds: [] });
  it("reach the learner and the guardians who may see fees, once", async () => {
    await set("invoices");
    const o = await as("owner");
    const p = await previewSingle(o, input());
    const confirm = { previewHash: p.hash, requestKey: randomUUID() };
    await issueSingle(o, input(), confirm);
    await issueSingle(o, input(), confirm);
    expect([await titles("ana"), await titles("mum"), await titles("dad"), await titles("bens")]).toEqual([["New invoice"], ["New invoice"], [], []]);
    await deliverDue();
    const text = JSON.stringify(await systemQuery("select subject, body from dev_outbox"));
    expect(text).toContain("new invoice");
    for (const secret of ["100", "School trip", "Learner"]) expect(text).not.toContain(secret);
  });
  it("of a whole run make one notice per person", async () => {
    await set("invoices");
    const o = await as("owner");
    const { id } = await createPlan(o, { name: "Term", currency: "USD", items: [{ label: "Tuition", amount: "300", scholarshipApplies: true }], installments: [{ dueDate: "2026-12-30", percent: "100" }] });
    await setPlanStatus(o, id, "active", 1);
    const personIds = [people.ana, people.ben];
    const p = await previewBatch(o, { planId: id, personIds });
    await issueBatch(o, { planId: id, personIds, previewHash: p.hash, requestKey: randomUUID() });
    expect([await titles("mum"), await titles("bens"), await titles("adults")]).toEqual([["New invoice"], ["New invoice"], []]);
  });
});

describe("news", () => {
  it("goes outside TamDan to everyone it is for, not to its author, and not twice into the inbox", async () => {
    await set("news");
    const post = { title: "Sports day", body: "Bring water.", audience: { campusIds: [], sectionIds: [], roles: ["guardian", "owner"] }, publishKey: randomUUID() };
    await publishAnnouncement(await as("owner"), post);
    await publishAnnouncement(await as("owner"), post);
    const email = (await sent()).filter((r) => r.channel === "email");
    expect(email.map((r) => r.name).sort()).toEqual(["adults", "bens", "dad", "mum"]);
    expect((await listInbox(await as("mum"))).map((i) => i.title)).toEqual(["Sports day"]);
  });
});
