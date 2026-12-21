// Spec 9 · Transfers: a university student takes two courses; a section transfer changes future
// rosters and keeps earlier attendance on the original register; a vocational learner joining
// mid-course is excluded from earlier registers.
import { describe, it, expect, beforeAll } from "vitest";
import { listEnrollments, transferEnrollment, sectionRoster } from "@/server/services/students";
import { getRegister, submitRegister, personAttendance } from "@/server/services/attendance";
import { closePeriod, listPeriods } from "@/server/services/academics";
import { directorDashboard } from "@/server/services/dashboard";
import { seeded, demoCtx, personByNumber, sectionByName, sessionOf, codeOf, TODAY } from "./helpers";
import { addDays } from "@/lib/dates";

const YESTERDAY = addDays(TODAY, -1);

describe("acceptance · transfers", () => {
  beforeAll(seeded);

  it("a university student takes two different courses and is counted once", async () => {
    const reg = await demoCtx("mekong.registrar", "mekong-demo");
    const rotha = await personByNumber("mekong-demo", "S-001");
    const active = (await listEnrollments(reg, rotha)).filter((e) => e.end_date === null);
    expect(active.map((e) => e.course_name).sort()).toEqual(["English 101", "Mathematics 101"]);
    const piseth = await demoCtx("mekong.lecturer1", "mekong-demo");
    for (const name of ["ENG101 Section A", "MATH101 Section A"]) {
      const s = await sessionOf(piseth, name);
      expect((await getRegister(piseth, s.id)).entries.map((e) => e.person_id)).toContain(rotha);
    }
    const owner = await demoCtx("mekong.owner", "mekong-demo");
    expect((await directorDashboard(owner, TODAY)).activeStudents).toBe(10);
  });

  it("transferring between sections changes future rosters and preserves previous attendance", async () => {
    const reg = await demoCtx("mekong.registrar", "mekong-demo");
    const sopheap = await personByNumber("mekong-demo", "S-002");
    const engA = await sectionByName("mekong-demo", "ENG101 Section A");
    const engB = await sectionByName("mekong-demo", "ENG101 Section B");
    const piseth = await demoCtx("mekong.lecturer1", "mekong-demo");
    const past = await sessionOf(piseth, "ENG101 Section A", YESTERDAY);
    const pastReg = await getRegister(piseth, past.id);
    await submitRegister(piseth, { sessionId: past.id, baseVersion: 0, submitKey: "transfer-past-a", marks: pastReg.entries.map((e) => ({ personId: e.person_id, status: e.person_id === sopheap ? "late" : "present" })) });

    const enrollment = (await listEnrollments(reg, sopheap)).find((e) => e.section_id === engA && e.end_date === null)!;
    await transferEnrollment(reg, { enrollmentId: enrollment.id, toSectionId: engB, effectiveDate: TODAY, reason: "timetable" });

    expect((await sectionRoster(reg, engA, TODAY)).map((r) => r.person_id)).not.toContain(sopheap);
    expect((await sectionRoster(reg, engA, YESTERDAY)).map((r) => r.person_id)).toContain(sopheap);
    expect((await sectionRoster(reg, engB, TODAY)).map((r) => r.person_id)).toContain(sopheap);
    const leakena = await demoCtx("mekong.lecturer2", "mekong-demo");
    const b = await sessionOf(leakena, "ENG101 Section B");
    expect((await getRegister(leakena, b.id)).entries.map((e) => e.person_id)).toContain(sopheap);
    const a = await sessionOf(piseth, "ENG101 Section A");
    expect((await getRegister(piseth, a.id)).entries.map((e) => e.person_id)).not.toContain(sopheap);
    const hist = await getRegister(reg, past.id);
    expect(hist.entries.find((e) => e.person_id === sopheap)?.status).toBe("late");
    const pa = await personAttendance(reg, sopheap);
    expect(pa.rows.map((r) => [r.date, r.section_name, r.status])).toEqual([[YESTERDAY, "ENG101 Section A", "late"]]);
    const closed = (await listEnrollments(reg, sopheap)).find((e) => e.id === enrollment.id)!;
    expect([closed.status, closed.end_date]).toEqual(["transferred", YESTERDAY]);
  });

  it("ending the semester preserves every enrollment and attendance record", async () => {
    const owner = await demoCtx("mekong.owner", "mekong-demo");
    const reg = await demoCtx("mekong.registrar", "mekong-demo");
    const sopheap = await personByNumber("mekong-demo", "S-002");
    const before = (await listEnrollments(reg, sopheap)).length;
    const [sem] = await listPeriods(owner);
    await closePeriod(owner, sem.id);
    const after = await listEnrollments(reg, sopheap);
    expect(after.length).toBe(before);
    expect(after.every((e) => e.end_date !== null)).toBe(true);
    expect((await personAttendance(reg, sopheap)).rows).toHaveLength(1);
  });

  it("a vocational learner joining mid-course is excluded from earlier registers", async () => {
    const early = addDays(TODAY, -5);
    const kosal = await demoCtx("riverside.trainer", "riverside-demo");
    const late = await personByNumber("riverside-demo", "T-005");
    const s = await sessionOf(kosal, "Electrical Cohort 1 — practical", early);
    const reg = await getRegister(kosal, s.id);
    expect(reg.entries).toHaveLength(4);
    expect(reg.entries.map((e) => e.person_id)).not.toContain(late);
    expect(await codeOf(submitRegister(kosal, { sessionId: s.id, baseVersion: 0, submitKey: "voc-early-1", marks: [...reg.entries.map((e) => ({ personId: e.person_id, status: "present" })), { personId: late, status: "absent" }] }))).toBe("validation");
    await submitRegister(kosal, { sessionId: s.id, baseVersion: 0, submitKey: "voc-early-2", marks: reg.entries.map((e) => ({ personId: e.person_id, status: "present" })) });
    for (const [d, n] of [[addDays(TODAY, -3), 5], [TODAY, 5]] as const) {
      const x = await sessionOf(kosal, "Electrical Cohort 1 — practical", d);
      expect((await getRegister(kosal, x.id)).entries.length).toBe(n);
    }
    const owner = await demoCtx("riverside.owner", "riverside-demo");
    expect((await personAttendance(owner, late)).rows).toEqual([]);
  });
});
