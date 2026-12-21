// Spec 9 · Roles: teacher sees only assigned rosters; guardian linked to one learner cannot open
// another; revoking the link removes access on the next request; adult learners need explicit
// authorisation; a student without an account can still be enrolled.
import { describe, it, expect, beforeAll } from "vitest";
import { makeUser, tokenOf } from "../helpers";
import { getStudent, listStudents, sectionRoster, revokeGuardianLink, listGuardianLinks, createStudent, enroll, addGuardianLink, setStudentAuthorization, myLearners } from "@/server/services/students";
import { getRegister, personAttendance, sessionsOn, submitRegister } from "@/server/services/attendance";
import { listSections } from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { loadWorkspaceCtx } from "@/server/access/context";
import { seeded, demoCtx, personByNumber, sectionByName, sessionOf, codeOf, TODAY } from "./helpers";
import { addDays } from "@/lib/dates";

describe("acceptance · roles", () => {
  beforeAll(seeded);

  it("a school teacher sees only the assigned homeroom roster", async () => {
    const dara = await demoCtx("dara", "sunrise-demo");
    expect((await listSections(dara)).map((s) => s.name)).toEqual(["Grade 7A"]);
    expect((await sessionsOn(dara, TODAY)).map((s) => s.section_name)).toEqual(["Grade 7A"]);
    expect(await sectionRoster(dara, await sectionByName("sunrise-demo", "Grade 7A"))).toHaveLength(20);
    expect(await codeOf(sectionRoster(dara, await sectionByName("sunrise-demo", "Grade 7B")))).toBe("forbidden");
    const owner = await demoCtx("sunrise.owner", "sunrise-demo");
    const s7b = await sessionOf(owner, "Grade 7B");
    expect(await codeOf(getRegister(dara, s7b.id))).toBe("not_found");
    expect(await codeOf(listStudents(dara))).toBe("forbidden");
    const mine = await getStudent(dara, await personByNumber("sunrise-demo", "S-003"));
    expect(mine.access).toBe("limited");
    expect([mine.birth_date, mine.email, mine.phone, mine.emergency_contact_phone]).toEqual([null, null, null, null]);
    expect(await codeOf(getStudent(dara, await personByNumber("sunrise-demo", "S-021")))).toBe("not_found");
  });

  it("each university lecturer sees the correct section roster", async () => {
    const piseth = await demoCtx("mekong.lecturer1", "mekong-demo");
    const leakena = await demoCtx("mekong.lecturer2", "mekong-demo");
    const engA = await sectionByName("mekong-demo", "ENG101 Section A");
    const engB = await sectionByName("mekong-demo", "ENG101 Section B");
    const math = await sectionByName("mekong-demo", "MATH101 Section A");
    expect((await listSections(piseth)).map((s) => s.name).sort()).toEqual(["ENG101 Section A", "ENG201 Section A", "MATH101 Section A"]);
    expect((await listSections(leakena)).map((s) => s.name).sort()).toEqual(["ENG101 Section B", "IT101 Section A", "KH101 Section A"]);
    expect((await sectionRoster(piseth, engA)).map((r) => r.student_number).sort()).toEqual(["S-001", "S-002", "S-003", "S-004", "S-005"]);
    expect((await sectionRoster(piseth, math)).length).toBe(4);
    expect((await sectionRoster(leakena, engB)).length).toBe(5);
    expect(await codeOf(sectionRoster(leakena, engA))).toBe("forbidden");
    expect(await codeOf(sectionRoster(piseth, engB))).toBe("forbidden");
  });

  it("a guardian linked to one learner cannot open another learner's record or attendance", async () => {
    const s001 = await personByNumber("sunrise-demo", "S-001");
    const s002 = await personByNumber("sunrise-demo", "S-002");
    const dara = await demoCtx("dara", "sunrise-demo");
    const s = await sessionOf(dara, "Grade 7A");
    const reg = await getRegister(dara, s.id);
    await submitRegister(dara, { sessionId: s.id, baseVersion: 0, submitKey: "roles-7a-submit", marks: reg.entries.map((e) => ({ personId: e.person_id, status: "present" })) });

    const g = await demoCtx("sunrise.guardian", "sunrise-demo");
    expect((await myLearners(g)).map((l) => l.student_number)).toEqual(["S-001"]);
    const own = await getStudent(g, s001);
    expect(own.access).toBe("guardian");
    expect(own.birth_date).toBeNull();
    expect((await personAttendance(g, s001)).rows).toHaveLength(1);
    expect(await codeOf(getStudent(g, s002))).toBe("not_found");
    expect(await codeOf(personAttendance(g, s002))).toBe("not_found");
    expect(await codeOf(listStudents(g))).toBe("forbidden");
    expect(await codeOf(getRegister(g, s.id))).toBe("not_found");
  });

  it("revoking the guardian link removes access on the next request", async () => {
    const s001 = await personByNumber("sunrise-demo", "S-001");
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    const link = (await listGuardianLinks(reg, s001)).find((l) => l.guardian_name === "Sophea Demo" && !l.revoked_at)!;
    await revokeGuardianLink(reg, link.id);
    const next = await demoCtx("sunrise.guardian", "sunrise-demo"); // next request rebuilds the context
    expect(next.guardianOf).toEqual([]);
    expect(await codeOf(getStudent(next, s001))).toBe("not_found");
    expect(await codeOf(personAttendance(next, s001))).toBe("not_found");
    expect(await myLearners(next)).toEqual([]);
  });

  it("guardian access to an adult learner is off until the learner (or authorised staff) authorises it", async () => {
    const reg = await demoCtx("mekong.registrar", "mekong-demo");
    const adult = await personByNumber("mekong-demo", "S-002");
    const parent = await makeUser("Adult Parent", "adult.parent@example.test");
    const link = await addGuardianLink(reg, { studentPersonId: adult, name: "Adult Parent", email: parent.email });
    // Registrars verify links; inviting accounts is an owner/director task.
    const owner = await demoCtx("mekong.owner", "mekong-demo");
    const inv = await createInvitation(owner, { email: parent.email, role: "guardian", personId: link.guardianPersonId });
    await acceptInvitation(parent, tokenOf(inv.link));
    const before = (await loadWorkspaceCtx(parent, "mekong-demo", { today: TODAY }))!;
    expect(before.guardianOf).toEqual([]);
    expect(await codeOf(getStudent(before, adult))).toBe("not_found");
    await setStudentAuthorization(reg, link.id, true);
    const after = (await loadWorkspaceCtx(parent, "mekong-demo", { today: TODAY }))!;
    expect((await getStudent(after, adult)).access).toBe("guardian");
  });

  it("a student without an account (or email) can be enrolled and appears on the register", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    const [campus] = await listCampuses(reg);
    const s = await createStudent(reg, { studentNumber: "S-050", displayName: "Noaccount Demo", campusId: campus.id });
    await enroll(reg, { personId: s.personId, sectionId: await sectionByName("sunrise-demo", "Grade 7B"), startDate: TODAY });
    const p = await getStudent(reg, s.personId);
    expect([p.has_account, p.email]).toEqual([false, null]);
    const mealea = await demoCtx("sunrise.teacher2", "sunrise-demo");
    const sess = await sessionOf(mealea, "Grade 7B");
    expect((await getRegister(mealea, sess.id)).entries.map((e) => e.student_number)).toContain("S-050");
    const y = await demoCtx("sunrise.teacher2", "sunrise-demo", addDays(TODAY, -1));
    const ys = await sessionOf(y, "Grade 7B", addDays(TODAY, -1));
    expect((await getRegister(y, ys.id)).entries.map((e) => e.student_number)).not.toContain("S-050");
  });
});
