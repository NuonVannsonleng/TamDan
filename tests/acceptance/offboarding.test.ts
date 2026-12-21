// Spec 9 · Offboarding: a teacher who is also a guardian is offboarded. Teaching access ends,
// historical registers remain, outstanding staff invitations are revoked and the independent,
// verified guardian access still works.
import { describe, it, expect, beforeAll } from "vitest";
import { tokenOf } from "../helpers";
import { offboardEmployee, offboardingPreview, getEmployee } from "@/server/services/employees";
import { getRegister, submitRegister, sessionsOn, personAttendance } from "@/server/services/attendance";
import { getStudent, sectionRoster, myLearners } from "@/server/services/students";
import { listSections } from "@/server/services/academics";
import { createInvitation, previewInvitation } from "@/server/services/invitations";
import { seeded, demoCtx, personByNumber, sectionByName, sessionOf, codeOf, TODAY } from "./helpers";
import { addDays } from "@/lib/dates";

const YESTERDAY = addDays(TODAY, -1);

describe("acceptance · offboarding", () => {
  beforeAll(seeded);

  it("teaching access ends, history remains, guardian access continues", async () => {
    const g7b = await sectionByName("sunrise-demo", "Grade 7B");
    const s002 = await personByNumber("sunrise-demo", "S-002");
    // Before: Mealea teaches 7B and submits yesterday's register.
    const before = await demoCtx("sunrise.teacher2", "sunrise-demo");
    expect([...before.roles].sort()).toEqual(["guardian", "teacher"]);
    const past = await sessionOf(before, "Grade 7B", YESTERDAY);
    const reg = await getRegister(before, past.id);
    await submitRegister(before, { sessionId: past.id, baseVersion: 0, submitKey: "offb-7b-yesterday", marks: reg.entries.map((e) => ({ personId: e.person_id, status: "present" })) });
    // Pending staff invitation for the same person (to be revoked by offboarding).
    const owner = await demoCtx("sunrise.owner", "sunrise-demo");
    const mealeaPerson = before.personId;
    const pending = await createInvitation(owner, { email: "sunrise.teacher2@demo.tamdan.test", role: "staff", personId: mealeaPerson });

    const hr = await demoCtx("sunrise.hr", "sunrise-demo");
    const preview = await offboardingPreview(hr, mealeaPerson);
    expect(preview.classes.map((c) => c.section_name)).toEqual(["Grade 7B"]); // needs reassignment
    await offboardEmployee(hr, mealeaPerson, { effectiveDate: TODAY, reason: "Moved away" });

    // Next request: only the guardian role remains.
    const after = await demoCtx("sunrise.teacher2", "sunrise-demo");
    expect([...after.roles]).toEqual(["guardian"]);
    expect(after.teachingSectionIds).toEqual([]);
    expect(await codeOf(sessionsOn(after, TODAY, { mine: true }))).toBe("forbidden");
    expect(await codeOf(sectionRoster(after, g7b))).toBe("forbidden");
    expect(await codeOf(getRegister(after, past.id))).toBe("not_found");
    expect(await codeOf(listSections(after))).toBe("forbidden");
    expect((await previewInvitation(tokenOf(pending.link))).state).toBe("revoked");

    // History preserved.
    const director = await demoCtx("sunrise.director", "sunrise-demo");
    const hist = await getRegister(director, past.id);
    expect([hist.register?.status, hist.register?.submitted_by_name, hist.entries.length]).toEqual(["submitted", "Mealea Demo", 4]);
    expect(hist.session.teachers.map((t) => t.name)).toEqual(["Mealea Demo"]);
    const emp = await getEmployee(hr, mealeaPerson);
    expect(emp.status).toBe("offboarded");
    expect(emp.assignments.map((a) => [a.section_name, a.end_date])).toEqual([["Grade 7B", YESTERDAY]]);
    // Today's 7B class is now unassigned (still listed for the director as pending).
    const todays = await sessionOf(director, "Grade 7B");
    expect(todays.teachers).toEqual([]);

    // Guardian access to the verified learner still works; nothing else.
    expect((await myLearners(after)).map((l) => l.student_number)).toEqual(["S-002"]);
    expect((await getStudent(after, s002)).access).toBe("guardian");
    expect((await personAttendance(after, s002)).rows.length).toBeGreaterThanOrEqual(0);
    expect(await codeOf(getStudent(after, await personByNumber("sunrise-demo", "S-003")))).toBe("not_found");
  });
});
