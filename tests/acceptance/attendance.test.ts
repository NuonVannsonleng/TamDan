// Spec 9 · Attendance: 20-person class, 16 present / 2 late / 1 absent / 1 excused → 18 of 19 = 94.7%.
// Correcting the absence → 100% with a visible audit entry. An unsubmitted second class stays pending.
import { describe, it, expect, beforeAll } from "vitest";
import { getRegister, submitRegister, correctEntry, formatRate, attendanceSummary } from "@/server/services/attendance";
import { directorDashboard } from "@/server/services/dashboard";
import { listAudit } from "@/server/services/members";
import { seeded, demoCtx, sessionOf, codeOf, TODAY } from "./helpers";

describe("acceptance · attendance", () => {
  beforeAll(seeded);

  it("before submission: no submitted records, nothing counted as absent, both classes pending", async () => {
    const d = await demoCtx("sunrise.director", "sunrise-demo");
    const dash = await directorDashboard(d, TODAY);
    expect(dash.attendance.all.submittedRegisters).toBe(0);
    expect(dash.attendance.all.rate).toBeNull();
    expect(dash.attendance.all.absent).toBe(0);
    expect(dash.today.missing.map((m) => m.section_name).sort()).toEqual(["Grade 7A", "Grade 7B"]);
  });

  it("16/2/1/1 → 18 of 19 (94.7%); correction → 100% with audit; second class pending", async () => {
    const dara = await demoCtx("dara", "sunrise-demo");
    const s = await sessionOf(dara, "Grade 7A");
    const reg = await getRegister(dara, s.id);
    expect(reg.entries).toHaveLength(20);
    expect(reg.entries.every((e) => e.status === null)).toBe(true); // everyone starts unmarked
    const marks = reg.entries.map((e, i) => ({ personId: e.person_id, status: i < 16 ? "present" : i < 18 ? "late" : i === 18 ? "absent" : "excused" }));
    // Every learner needs a mark before submission.
    expect(await codeOf(submitRegister(dara, { sessionId: s.id, baseVersion: 0, submitKey: "att-incomplete", marks: marks.slice(0, 19) }))).toBe("validation");
    await submitRegister(dara, { sessionId: s.id, baseVersion: 0, submitKey: "att-submit-7a", marks });

    const d = await demoCtx("sunrise.director", "sunrise-demo");
    const dash = await directorDashboard(d, TODAY);
    const all = dash.attendance.all;
    expect([all.present, all.late, all.absent, all.excused, all.attended, all.eligible, formatRate(all)]).toEqual([16, 2, 1, 1, 18, 19, "94.7%"]);
    expect(dash.attendance.daily.eligible).toBe(19); // homeroom = daily register
    expect(dash.today.submitted).toBe(1);
    expect(dash.today.missing.map((m) => m.section_name)).toEqual(["Grade 7B"]);
    expect(dash.activeStudents).toBe(24);

    const view = await getRegister(d, s.id);
    const absent = view.entries.find((e) => e.status === "absent")!;
    expect(await codeOf(correctEntry(d, { entryId: absent.entry_id, newStatus: "present", reason: "" }))).toBe("validation");
    await correctEntry(d, { entryId: absent.entry_id, newStatus: "present", reason: "Arrived late with a note from the office" });
    const after = await directorDashboard(d, TODAY);
    expect([after.attendance.all.attended, after.attendance.all.eligible, formatRate(after.attendance.all)]).toEqual([19, 19, "100%"]);
    const corrected = await getRegister(d, s.id);
    expect(corrected.corrections).toHaveLength(1);
    expect(corrected.corrections[0]).toMatchObject({ old_status: "absent", new_status: "present", editor: "Vichea Demo" });
    const entry = corrected.entries.find((e) => e.person_id === absent.person_id)!;
    expect([entry.status, entry.original_status, entry.corrected]).toEqual(["present", "absent", true]);
    const audit = await listAudit(d);
    const ev = audit.find((e) => e.action === "attendance.corrected")!;
    expect(ev).toBeTruthy();
    expect(ev.actor_name).toBe("Vichea Demo");
    expect(JSON.stringify(ev.details)).not.toContain("note from the office"); // reason stays in the restricted record
    expect(after.today.missing.map((m) => m.section_name)).toEqual(["Grade 7B"]);
  });

  it("all-excused register: no eligible marks (rate shown as —)", async () => {
    const mealea = await demoCtx("sunrise.teacher2", "sunrise-demo");
    const s = await sessionOf(mealea, "Grade 7B");
    const reg = await getRegister(mealea, s.id);
    await submitRegister(mealea, { sessionId: s.id, baseVersion: 0, submitKey: "att-7b-excused", marks: reg.entries.map((e) => ({ personId: e.person_id, status: "excused" })) });
    const d = await demoCtx("sunrise.director", "sunrise-demo");
    const sum = await attendanceSummary(d, { from: TODAY, to: TODAY, sectionId: s.section_id });
    expect([sum.all.eligible, sum.all.rate, formatRate(sum.all)]).toEqual([0, null, "—"]);
  });
});
