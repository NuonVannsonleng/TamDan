// Admissions (phase 2, milestone 5): cycles, applications, decisions and enrolment.
// Applicants are identified only by their own account; staff access is module-, permission- and
// campus-scoped; a second institution's ids never work.
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, tryCtx, makeInstitution, expectCode, latestLinkTo, tokenOf } from "./helpers";
import { systemQuery, systemTx } from "@/server/db";
import { seedAdmissions } from "@/server/dev/seed-admissions";
import { getUser } from "@/server/services/accounts";
import type { UserRow } from "@/server/services/accounts";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { createProgram, createSection } from "@/server/services/academics";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { getStudent, listProgramEnrollments, listEnrollments } from "@/server/services/students";
import {
  createCycle,
  decideApplication,
  enrollApplicant,
  getApplication,
  getCycle,
  getMyApplication,
  getMyApplicationForCycle,
  getOpenCycle,
  listApplications,
  listCycles,
  listMyApplications,
  listOpenCycles,
  saveApplication,
  setCycleStatus,
  suggestStudentNumber,
  updateCycle,
  withdrawApplication,
  OVERRIDE_PREFIX,
} from "@/server/services/admissions";

const TODAY = "2026-12-21";
const OPTS = { today: TODAY };

const form = (over: Record<string, unknown> = {}) => ({
  givenName: "Applicant",
  familyName: "Demo",
  birthDate: "2014-03-02",
  email: "family.contact@example.test",
  phone: "",
  guardianName: "Guardian Demo",
  guardianPhone: "012 000 000",
  previousSchool: "Synthetic Primary",
  statement: "I would like to join Grade 7.",
  ...over,
});

async function setModule(slug: string, on: boolean) {
  await systemQuery("update institutions set modules = modules || jsonb_build_object('admissions', $2::boolean) where slug=$1", [slug, on]);
}

describe("admissions", () => {
  let owner: UserRow;
  let o: Awaited<ReturnType<typeof ctxFor>>;
  let mainCampus: string;
  let northCampus: string;
  let programId: string;
  let sectionId: string;
  let cycleId: string;
  let northCycleId: string;
  let otherCycleId: string;
  let otherAppId: string;
  const SLUG = "adm-a";

  beforeAll(async () => {
    await freshDb();
    owner = await makeUser("Adm Owner");
    await makeInstitution(owner, SLUG);
    await setModule(SLUG, true);
    o = await ctxFor(owner, SLUG, TODAY);
    mainCampus = (await listCampuses(o))[0].id;
    northCampus = (await addCampus(o, "North campus")).id;
    programId = (await createProgram(o, { name: "Grade 7", kind: "grade" }))!.id;
    sectionId = (await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: mainCampus, programId, capacity: 30 }))!.id;
    cycleId = (await createCycle(o, { name: "Grade 7 intake 2027", campusId: mainCampus, programId, opensOn: "2026-12-01", closesOn: "2027-01-31", capacity: "2", instructions: "Bring a school report." })).id;
    await setCycleStatus(o, cycleId, "open");
    northCycleId = (await createCycle(o, { name: "North intake", campusId: northCampus, opensOn: "2026-12-01", closesOn: "2027-01-31" })).id;
    await setCycleStatus(o, northCycleId, "open");

    // A second institution with its own open cycle and an application.
    const owner2 = await makeUser("Adm Owner Two");
    await makeInstitution(owner2, "adm-b");
    await setModule("adm-b", true);
    const o2 = await ctxFor(owner2, "adm-b", TODAY);
    const c2 = (await listCampuses(o2))[0].id;
    otherCycleId = (await createCycle(o2, { name: "Other intake", campusId: c2, opensOn: "2026-12-01", closesOn: "2027-01-31" })).id;
    await setCycleStatus(o2, otherCycleId, "open");
    const otherApplicant = await makeUser("Other Applicant");
    otherAppId = (await saveApplication(otherApplicant, "adm-b", otherCycleId, form(), "submit", OPTS)).id;
  });

  it("publishes only open cycles, with no record data", async () => {
    const pub = await listOpenCycles(SLUG, OPTS);
    expect(pub?.cycles.map((c) => c.name).sort()).toEqual(["Grade 7 intake 2027", "North intake"]);
    expect(Object.keys(pub!.cycles[0]).sort()).toEqual(["campus_name", "closes_on", "id", "instructions", "name", "opens_on", "program_name"]);
    // Outside the window, nothing is open: same answer as an unknown institution.
    expect(await listOpenCycles(SLUG, { today: "2027-02-01" })).toBeNull();
    expect(await listOpenCycles("no-such-school", OPTS)).toBeNull();
    // A draft (unopened) cycle is not published.
    const draft = await createCycle(o, { name: "Hidden draft", campusId: mainCampus, opensOn: "2026-12-01", closesOn: "2027-01-31" });
    expect(await getOpenCycle(SLUG, draft.id, OPTS)).toBeNull();
    expect((await getOpenCycle(SLUG, cycleId, OPTS))?.cycle.name).toBe("Grade 7 intake 2027");
    // Another institution's cycle id through this slug is not found.
    expect(await getOpenCycle(SLUG, otherCycleId, OPTS)).toBeNull();
  });

  it("requires a verified account to apply and validates required fields", async () => {
    const unverified = await makeUser("Unverified Applicant", undefined, false);
    await expectCode(saveApplication(unverified, SLUG, cycleId, form(), "submit", OPTS), "unverified");
    await expectCode(saveApplication(unverified, SLUG, cycleId, form(), "draft", OPTS), "unverified");
    const a = await makeUser("Validation Applicant");
    const e = (await expectCode(saveApplication(a, SLUG, cycleId, form({ givenName: "", birthDate: "", email: "", phone: "" }), "submit", OPTS), "validation")) as { fields: Record<string, string> };
    expect(Object.keys(e.fields).sort()).toEqual(["birthDate", "email", "givenName", "phone"]);
    await expectCode(saveApplication(a, SLUG, cycleId, form({ statement: "x".repeat(4001) }), "submit", OPTS), "validation");
    // A phone number alone is enough contact.
    const ok = await saveApplication(a, SLUG, cycleId, form({ email: "", phone: "012 345 678" }), "submit", OPTS);
    expect(ok.status).toBe("submitted");
    // Applying never creates a membership.
    expect(await tryCtx(a, SLUG, TODAY)).toBeNull();
  });

  it("denies submitting outside the open window or to a closed cycle", async () => {
    const a = await makeUser("Late Applicant");
    await expectCode(saveApplication(a, SLUG, cycleId, form(), "submit", { today: "2027-02-01" }), "conflict"); // after closing date
    await expectCode(saveApplication(a, SLUG, northCycleId, form(), "submit", { today: "2026-11-30" }), "conflict"); // before opening
    expect(await getMyApplicationForCycle(a, SLUG, cycleId)).toBeNull();
    const closed = await createCycle(o, { name: "Closed one", campusId: mainCampus, opensOn: "2026-12-01", closesOn: "2027-01-31" });
    await expectCode(saveApplication(a, SLUG, closed.id, form(), "submit", OPTS), "conflict");
    // With another cycle open, a cycle past its closing date is refused as closed.
    const past = await createCycle(o, { name: "Past cycle", campusId: mainCampus, opensOn: "2026-10-01", closesOn: "2026-11-30" });
    await setCycleStatus(o, past.id, "open");
    await expectCode(saveApplication(a, SLUG, past.id, form(), "submit", OPTS), "conflict");
  });

  it("keeps drafts private, blocks a second active application and allows withdrawal", async () => {
    const a = await makeUser("Draft Applicant");
    const d1 = await saveApplication(a, SLUG, cycleId, form({ familyName: "" }), "draft", OPTS);
    expect(d1.status).toBe("draft");
    // Staff do not see drafts.
    const before = await listApplications(o, cycleId);
    expect(before.rows.some((r) => r.id === d1.id)).toBe(false);
    await expectCode(getApplication(o, d1.id), "not_found");
    // Saving again updates the same draft; a stale version is refused.
    const d2 = await saveApplication(a, SLUG, cycleId, form({ familyName: "Draft", version: d1.version }), "draft", OPTS);
    expect(d2.id).toBe(d1.id);
    await expectCode(saveApplication(a, SLUG, cycleId, form({ version: d1.version }), "draft", OPTS), "conflict");
    const sub = await saveApplication(a, SLUG, cycleId, form({ version: d2.version }), "submit", OPTS);
    expect(sub.id).toBe(d1.id);
    // One active application per cycle.
    await expectCode(saveApplication(a, SLUG, cycleId, form(), "submit", OPTS), "conflict");
    await expectCode(saveApplication(a, SLUG, cycleId, form(), "draft", OPTS), "conflict");
    expect((await getMyApplicationForCycle(a, SLUG, cycleId))?.status).toBe("submitted");
    await withdrawApplication(a, sub.id);
    expect((await getMyApplication(a, sub.id)).status).toBe("withdrawn");
    await expectCode(withdrawApplication(a, sub.id), "conflict");
    // After withdrawing, a new application is possible.
    const again = await saveApplication(a, SLUG, cycleId, form(), "submit", OPTS);
    expect(again.id).not.toBe(sub.id);
    expect((await listMyApplications(a)).map((x) => x.status).sort()).toEqual(["submitted", "withdrawn"]);
  });

  it("an applicant cannot see or withdraw another applicant's application", async () => {
    const a = await makeUser("Owner Applicant");
    const b = await makeUser("Nosy Applicant");
    const app = await saveApplication(a, SLUG, cycleId, form(), "submit", OPTS);
    await expectCode(getMyApplication(b, app.id), "not_found");
    await expectCode(withdrawApplication(b, app.id), "not_found");
    expect(await getMyApplicationForCycle(b, SLUG, cycleId)).toBeNull();
    expect(await listMyApplications(b)).toEqual([]);
    await expectCode(getMyApplication(b, otherAppId), "not_found");
    expect((await getMyApplication(a, app.id)).status).toBe("submitted");
  });

  it("enforces the decision workflow, notes, versions and capacity", async () => {
    const mk = async (n: string) => {
      const u = await makeUser(n);
      return { u, id: (await saveApplication(u, SLUG, cycleId, form({ givenName: n }), "submit", OPTS)).id };
    };
    const x = await mk("Decision One");
    let v = (await getApplication(o, x.id)).version;
    // submitted → accepted directly is not a valid move.
    await expectCode(decideApplication(o, x.id, { to: "accepted", version: v }), "conflict");
    const r1 = await decideApplication(o, x.id, { to: "under_review", version: v });
    expect(r1.status).toBe("under_review");
    // Stale version.
    await expectCode(decideApplication(o, x.id, { to: "rejected", note: "No places", version: v }), "conflict");
    v = r1.version;
    // Reject and waitlist need a note.
    const e = (await expectCode(decideApplication(o, x.id, { to: "rejected", version: v }), "validation")) as { fields: Record<string, string> };
    expect(e.fields.note).toBe("admissions.error.noteRequired");
    await expectCode(decideApplication(o, x.id, { to: "waitlisted", note: "", version: v }), "validation");
    const w = await decideApplication(o, x.id, { to: "waitlisted", note: "You are on the waiting list.", version: v });
    // The applicant sees the decision note once decided.
    expect((await getMyApplication(x.u, x.id)).decision_note).toBe("You are on the waiting list.");
    const acc = await decideApplication(o, x.id, { to: "accepted", note: "Welcome", version: w.version });
    expect(acc.status).toBe("accepted");

    // Capacity 2: a second acceptance reaches capacity (warning), a third needs an override.
    const y = await mk("Decision Two");
    const yr = await decideApplication(o, y.id, { to: "under_review", version: (await getApplication(o, y.id)).version });
    // The decision note is not shown before a decision.
    expect((await getMyApplication(y.u, y.id)).decision_note).toBeNull();
    const ya = await decideApplication(o, y.id, { to: "accepted", version: yr.version });
    expect(ya.warnings).toContain("capacityReached");
    const z = await mk("Decision Three");
    const zr = await decideApplication(o, z.id, { to: "under_review", version: (await getApplication(o, z.id)).version });
    await expectCode(decideApplication(o, z.id, { to: "accepted", version: zr.version }), "conflict");
    await expectCode(decideApplication(o, z.id, { to: "accepted", version: zr.version, override: "on" }), "validation");
    await decideApplication(o, z.id, { to: "accepted", version: zr.version, override: "on", overrideReason: "Sibling already enrolled" });
    const detail = await getApplication(o, z.id);
    expect(detail.events.at(-1)?.note?.startsWith(OVERRIDE_PREFIX)).toBe(true);
    // The override reason is staff-only.
    expect((await getMyApplication(z.u, z.id)).decision_note).toBeNull();
    // Withdrawing after a decision is refused.
    await expectCode(withdrawApplication(z.u, z.id), "conflict");
    const audits = await systemQuery<{ n: number }>("select count(*)::int as n from audit_events where target_id=$1 and action='application.status_changed'", [z.id]);
    expect(audits[0].n).toBe(2);
    expect((await getCycle(o, cycleId)).placed).toBe(3);
  });

  it("enrolls an accepted applicant once, creating the student and program enrolment", async () => {
    const u = await makeUser("Enrol Applicant");
    const id = (await saveApplication(u, SLUG, northCycleId, form({ givenName: "Enrol", localName: "សិស្ស ដេម៉ូ" }), "submit", OPTS)).id;
    let v = (await getApplication(o, id)).version;
    // Not accepted yet.
    await expectCode(enrollApplicant(o, id, { version: v, studentNumber: "ADM-1", startDate: TODAY }), "conflict");
    v = (await decideApplication(o, id, { to: "under_review", version: v })).version;
    v = (await decideApplication(o, id, { to: "accepted", version: v })).version;
    const num = await suggestStudentNumber(o);
    expect(num).toBe("ADM-2026-001");
    const r = await enrollApplicant(o, id, { version: v, studentNumber: num, startDate: TODAY });
    expect(r.invited).toBe(false);
    const st = await getStudent(o, r.personId);
    expect(st.campus_id).toBe(northCampus);
    expect(st.student_number).toBe(num);
    expect(st.local_name).toBe("សិស្ស ដេម៉ូ");
    const app = await getApplication(o, id);
    expect(app.status).toBe("enrolled");
    expect(app.student_person_id).toBe(r.personId);
    // Cannot enroll twice.
    await expectCode(enrollApplicant(o, id, { version: app.version, studentNumber: "ADM-X", startDate: TODAY }), "conflict");
    expect(await suggestStudentNumber(o)).toBe("ADM-2026-002");
    // The applicant still has no workspace access.
    expect(await tryCtx(u, SLUG, TODAY)).toBeNull();
    expect((await getMyApplication(u, id)).status).toBe("enrolled");
  });

  it("scopes staff by permission and campus; denies a teacher", async () => {
    const reg = await makeUser("North Registrar", "north.registrar@example.test");
    const inv = await createInvitation(o, { email: reg.email, role: "registrar", campusId: northCampus });
    await acceptInvitation(reg, tokenOf(inv.link));
    const r = await ctxFor(reg, SLUG, TODAY);
    expect((await listCycles(r)).map((c) => c.id)).toEqual([northCycleId]);
    await expectCode(getCycle(r, cycleId), "not_found");
    await expectCode(listApplications(r, cycleId), "not_found");
    const someMainApp = (await listApplications(o, cycleId)).rows[0].id;
    await expectCode(getApplication(r, someMainApp), "not_found");
    await expectCode(decideApplication(r, someMainApp, { to: "under_review", version: 1 }), "not_found");
    await expectCode(createCycle(r, { name: "Main by north", campusId: mainCampus, opensOn: "2026-12-01", closesOn: "2027-01-31" }), "forbidden");
    await expectCode(updateCycle(r, cycleId, { name: "x", campusId: mainCampus, opensOn: "2026-12-01", closesOn: "2027-01-31" }), "not_found");
    // Registrars cannot send invitations, so the invite option is refused up front.
    const u = await makeUser("North Applicant");
    let v = (await saveApplication(u, SLUG, northCycleId, form(), "submit", OPTS)).version;
    const appId = (await getMyApplicationForCycle(u, SLUG, northCycleId))!.id;
    v = (await decideApplication(r, appId, { to: "under_review", version: v })).version;
    v = (await decideApplication(r, appId, { to: "accepted", version: v })).version;
    await expectCode(enrollApplicant(r, appId, { version: v, studentNumber: "N-1", startDate: TODAY, invite: "on" }), "forbidden");
    expect((await getApplication(r, appId)).status).toBe("accepted");
    await enrollApplicant(r, appId, { version: v, studentNumber: "N-1", startDate: TODAY });

    const teacher = await makeUser("Adm Teacher", "adm.teacher@example.test");
    const ti = await createInvitation(o, { email: teacher.email, role: "teacher" });
    await acceptInvitation(teacher, tokenOf(ti.link));
    const t = await ctxFor(teacher, SLUG, TODAY);
    await expectCode(listCycles(t), "forbidden");
    await expectCode(getCycle(t, cycleId), "forbidden");
    await expectCode(createCycle(t, { name: "T", campusId: mainCampus, opensOn: "2026-12-01", closesOn: "2027-01-31" }), "forbidden");
    await expectCode(decideApplication(t, appId, { to: "under_review", version: 1 }), "forbidden");
  });

  it("denies a second institution's cycle and application ids", async () => {
    await expectCode(getCycle(o, otherCycleId), "not_found");
    await expectCode(listApplications(o, otherCycleId), "not_found");
    await expectCode(getApplication(o, otherAppId), "not_found");
    await expectCode(decideApplication(o, otherAppId, { to: "under_review", version: 1 }), "not_found");
    await expectCode(enrollApplicant(o, otherAppId, { version: 1, studentNumber: "X-1", startDate: TODAY }), "not_found");
    await expectCode(setCycleStatus(o, otherCycleId, "closed"), "not_found");
    const a = await makeUser("Cross Applicant");
    await expectCode(saveApplication(a, SLUG, otherCycleId, form(), "submit", OPTS), "not_found");
  });

  it("module off denies staff and the public pages", async () => {
    await setModule(SLUG, false);
    try {
      const off = await ctxFor(owner, SLUG, TODAY);
      await expectCode(listCycles(off), "forbidden");
      await expectCode(getCycle(off, cycleId), "forbidden");
      await expectCode(createCycle(off, { name: "Off", campusId: mainCampus, opensOn: "2026-12-01", closesOn: "2027-01-31" }), "forbidden");
      expect(await listOpenCycles(SLUG, OPTS)).toBeNull();
      expect(await getOpenCycle(SLUG, cycleId, OPTS)).toBeNull();
      const a = await makeUser("Off Applicant");
      await expectCode(saveApplication(a, SLUG, cycleId, form(), "submit", OPTS), "not_found");
    } finally {
      await setModule(SLUG, true);
    }
    // Admissions also needs the students module.
    await systemQuery("update institutions set modules = modules || '{\"students\": false}'::jsonb where slug=$1", [SLUG]);
    try {
      expect(await listOpenCycles(SLUG, OPTS)).toBeNull();
      await expectCode(listCycles(await ctxFor(owner, SLUG, TODAY)), "forbidden");
    } finally {
      await systemQuery("update institutions set modules = modules || '{\"students\": true}'::jsonb where slug=$1", [SLUG]);
    }
  });

  it("acceptance: apply → review → accept → enroll → invited student signs in to the right workspace", async () => {
    const applicant = await makeUser("Acceptance Applicant", "acceptance.applicant@example.test");
    // The family applies with their own account.
    const draft = await saveApplication(applicant, SLUG, northCycleId, form({ givenName: "Sreymom" }), "draft", OPTS);
    const sub = await saveApplication(applicant, SLUG, northCycleId, form({ givenName: "Sreymom", version: draft.version }), "submit", OPTS);
    // Staff review and accept.
    const list = await listApplications(o, northCycleId, { status: "submitted" });
    const row = list.rows.find((x) => x.id === sub.id)!;
    expect(row.given_name).toBe("Sreymom");
    let v = (await decideApplication(o, sub.id, { to: "under_review", version: sub.version })).version;
    v = (await decideApplication(o, sub.id, { to: "accepted", note: "Congratulations", version: v })).version;
    expect((await getMyApplication(applicant, sub.id)).decision_note).toBe("Congratulations");
    // North has no section, so place them via the main-campus section is refused (wrong campus).
    await expectCode(enrollApplicant(o, sub.id, { version: v, studentNumber: "ACC-1", startDate: TODAY, sectionId }), "validation");
    const northSection = (await createSection(o, { name: "North 7A", kind: "homeroom", campusId: northCampus, programId }))!.id;
    const r = await enrollApplicant(o, sub.id, { version: v, studentNumber: "ACC-1", startDate: TODAY, sectionId: northSection, invite: "on" });
    expect(r.invited).toBe(true);
    expect((await listEnrollments(o, r.personId)).map((e) => e.section_id)).toEqual([northSection]);
    expect((await listProgramEnrollments(o, r.personId)).length).toBe(0); // the north cycle has no program
    // No access until the invitation is accepted by the same account.
    expect(await tryCtx(applicant, SLUG, TODAY)).toBeNull();
    const link = await latestLinkTo(applicant.email);
    await acceptInvitation(applicant, tokenOf(link));
    const s = await ctxFor(applicant, SLUG, TODAY);
    expect(s.isStudent).toBe(true);
    expect(s.personId).toBe(r.personId);
    expect([...s.roles]).toEqual(["student"]);
    // …and not into the other institution.
    expect(await tryCtx(applicant, "adm-b", TODAY)).toBeNull();
    // Program enrolment is created when the cycle has a program.
    const u2 = await makeUser("Program Applicant");
    const p = await saveApplication(u2, SLUG, cycleId, form(), "submit", OPTS);
    let v2 = (await decideApplication(o, p.id, { to: "under_review", version: p.version })).version;
    v2 = (await decideApplication(o, p.id, { to: "waitlisted", note: "Full for now", version: v2 })).version;
    v2 = (await decideApplication(o, p.id, { to: "accepted", version: v2, override: "on", overrideReason: "Place freed up" })).version;
    const e2 = await enrollApplicant(o, p.id, { version: v2, studentNumber: "ACC-2", startDate: TODAY, sectionId });
    expect((await listProgramEnrollments(o, e2.personId)).map((x) => x.program_name)).toEqual(["Grade 7"]);
    // Duplicate student numbers are a field error, and nothing is half-created.
    const u3 = await makeUser("Dup Number Applicant");
    const p3 = await saveApplication(u3, SLUG, northCycleId, form(), "submit", OPTS);
    let v3 = (await decideApplication(o, p3.id, { to: "under_review", version: p3.version })).version;
    v3 = (await decideApplication(o, p3.id, { to: "accepted", version: v3 })).version;
    await expectCode(enrollApplicant(o, p3.id, { version: v3, studentNumber: "ACC-2", startDate: TODAY }), "validation");
    expect((await getApplication(o, p3.id)).status).toBe("accepted");
  });

  it("demo seed adds an open cycle with three applications and a closed cycle", async () => {
    const own = await makeUser("Seed Owner");
    const inst = await makeInstitution(own, "adm-seed");
    const so = await ctxFor(own, "adm-seed", TODAY);
    const campus = (await listCampuses(so))[0].id;
    const prog = (await createProgram(so, { name: "Grade 7", kind: "grade" }))!.id;
    const r = await systemTx((tx) => seedAdmissions(tx, { institutionId: inst.id, campusId: campus, programId: prog, staffUserId: own.id, today: TODAY }));
    const pub = await listOpenCycles("adm-seed", OPTS);
    expect(pub?.cycles.map((c) => c.id)).toEqual([r.openCycleId]);
    const so2 = await ctxFor(own, "adm-seed", TODAY);
    const apps = await listApplications(so2, r.openCycleId);
    expect(Object.keys(apps.counts).sort()).toEqual(["accepted", "submitted", "under_review"]);
    expect((await getCycle(so2, r.closedCycleId)).status).toBe("closed");
    // Applicant accounts are verified, have no membership and see only their own application.
    const [u] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [r.applicantEmails[2]]);
    const applicant = (await getUser(u.id))!;
    expect(applicant.email_verified_at).not.toBeNull();
    expect(await tryCtx(applicant, "adm-seed", TODAY)).toBeNull();
    const mine = await listMyApplications(applicant);
    expect(mine.map((m) => m.status)).toEqual(["accepted"]);
    expect(mine[0].decision_note).toContain("demo message");
    // The accepted application can be enrolled with the regular workflow.
    const detail = await getApplication(so2, mine[0].id);
    await enrollApplicant(so2, detail.id, { version: detail.version, studentNumber: "SEED-1", startDate: TODAY });
  });
});
