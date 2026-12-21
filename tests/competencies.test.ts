// Vocational competencies (phase 2 milestone 4): framework, trainer judgements with history,
// section grid, learner progress for learner / guardian / staff, module switch and isolation.
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createPeriod, createProgram, createCourse, createSection, assignTeacher } from "@/server/services/academics";
import { addGuardianLink, createStudent, enroll } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { listCampuses } from "@/server/services/campuses";
import {
  competencySections,
  createCompetency,
  learnerProgress,
  listFramework,
  recordOutcome,
  sectionGrid,
  setCompetencyArchived,
  updateCompetency,
} from "@/server/services/competencies";
import { systemQuery } from "@/server/db";
import type { WorkspaceCtx } from "@/server/access/context";
import type { UserRow } from "@/server/services/accounts";

const TODAY = "2026-12-21";
const START = "2026-11-01";

describe("competency records", () => {
  let o: WorkspaceCtx;
  let campusId: string;
  let programId: string;
  let courseId: string;
  const sec: Record<string, string> = {};
  const learner: Record<string, string> = {};
  const comp: Record<string, string> = {};
  const users: Record<string, UserRow> = {};
  const as = (k: string) => ctxFor(users[k], "voc", TODAY);
  let other: { sectionId: string; competencyId: string; personId: string };

  async function account(key: string, role: string, personId: string, email = `${key}.comp@example.test`) {
    users[key] = await makeUser(key, email);
    await acceptInvitation(users[key], tokenOf((await createInvitation(o, { email, role, personId })).link));
  }

  beforeAll(async () => {
    await freshDb();
    const owner = await makeUser("Comp Owner");
    await makeInstitution(owner, "voc", "vocational");
    o = await ctxFor(owner, "voc", TODAY);
    campusId = (await listCampuses(o))[0].id;
    const intake = (await createPeriod(o, { name: "Intake", kind: "intake", startDate: START, endDate: "2027-03-31" })).id;
    programId = (await createProgram(o, { name: "Electrical installation", code: "ELEC", kind: "trade" }))!.id;
    courseId = (await createCourse(o, { name: "Domestic wiring", code: "EL1", programId }))!.id;
    for (const k of ["c1", "c2"])
      sec[k] = (await createSection(o, { name: `Cohort ${k}`, kind: "cohort", campusId, periodId: intake, programId, courseId, startDate: START })).id;
    for (const [k, s] of [["l1", "c1"], ["l2", "c1"], ["l3", "c2"]] as const) {
      learner[k] = (await createStudent(o, { studentNumber: `T-${k}`, displayName: `Trainee ${k}`, campusId, enrollmentDate: START })).personId;
      await enroll(o, { personId: learner[k], sectionId: sec[s], startDate: START });
    }
    for (const [k, s] of [["trainerA", "c1"], ["trainerB", "c2"]] as const) {
      const emp = await createEmployee(o, { employeeNumber: k, displayName: k, jobTitle: "Trainer", isEducator: true, campusIds: [campusId], email: `${k}.comp@example.test`, startDate: START });
      await assignTeacher(o, { sectionId: sec[s], personId: emp.personId, startDate: START });
      await account(k, "teacher", emp.personId);
    }
    await account("l1", "student", learner.l1);
    const g = await addGuardianLink(o, { studentPersonId: learner.l1, name: "Guardian Comp", email: "guardian.comp@example.test", relationship: "mother" });
    await account("guardian", "guardian", g.guardianPersonId, "guardian.comp@example.test");

    // Second institution with its own framework and learner.
    const owner2 = await makeUser("Comp Owner 2");
    await makeInstitution(owner2, "voc2", "vocational");
    const o2 = await ctxFor(owner2, "voc2", TODAY);
    const c2 = (await listCampuses(o2))[0].id;
    const course2 = (await createCourse(o2, { name: "Welding", code: "W1" }))!.id;
    const sec2 = (await createSection(o2, { name: "Welding cohort", kind: "cohort", campusId: c2, courseId: course2, startDate: START })).id;
    const p2 = (await createStudent(o2, { studentNumber: "W-1", displayName: "Welder", campusId: c2, enrollmentDate: START })).personId;
    await enroll(o2, { personId: p2, sectionId: sec2, startDate: START });
    const k2 = await createCompetency(o2, { courseId: course2, title: "Strike an arc" });
    other = { sectionId: sec2, competencyId: k2.id, personId: p2 };
  });

  it("manages the framework (academics.manage only)", async () => {
    comp.safety = (await createCompetency(o, { courseId, code: "EL1-01", title: "Work safely with electricity" })).id;
    comp.cable = (await createCompetency(o, { courseId, code: "EL1-02", title: "Terminate cables" })).id;
    comp.trade = (await createCompetency(o, { programId, code: "ELEC-A", title: "Read wiring diagrams" })).id;
    comp.old = (await createCompetency(o, { courseId, title: "Old item" })).id;
    await expectCode(createCompetency(o, { courseId, programId, title: "Both" }), "validation");
    await expectCode(createCompetency(o, { title: "Neither" }), "validation");
    await expectCode(createCompetency(o, { courseId: other.competencyId, title: "Bad course" }), "not_found");
    await updateCompetency(o, comp.cable, { code: "EL1-02", title: "Terminate and test cables" });
    await setCompetencyArchived(o, comp.old, true);
    const list = await listFramework(o, { courseId });
    expect(list.map((c) => c.code)).toEqual(["EL1-01", "EL1-02"]);
    const ta = await as("trainerA");
    await expectCode(createCompetency(ta, { courseId, title: "Trainer edit" }), "forbidden");
  });

  it("trainers record outcomes only for their own sections; history is kept and the latest wins", async () => {
    const ta = await as("trainerA");
    const tb = await as("trainerB");
    const base = { sectionId: sec.c1, personId: learner.l1, competencyId: comp.safety };
    await expectCode(recordOutcome(tb, { ...base, outcome: "competent", assessedOn: TODAY }), "not_found");
    await expectCode(sectionGrid(tb, sec.c1), "not_found");
    await recordOutcome(ta, { ...base, outcome: "not_yet_competent", evidence: "Missed lock-out step", assessedOn: "2026-12-10" });
    await recordOutcome(ta, { ...base, outcome: "competent", evidence: "Practical observed", assessedOn: TODAY });
    await recordOutcome(ta, { ...base, competencyId: comp.trade, outcome: "competent", assessedOn: TODAY });
    // Validation: future date, competency of another course, learner not in the section, archived competency.
    await expectCode(recordOutcome(ta, { ...base, outcome: "competent", assessedOn: "2026-12-30" }), "validation");
    await expectCode(recordOutcome(ta, { ...base, personId: learner.l3, outcome: "competent", assessedOn: TODAY }), "validation");
    await expectCode(recordOutcome(ta, { ...base, competencyId: comp.old, outcome: "competent", assessedOn: TODAY }), "validation");
    await expectCode(recordOutcome(ta, { ...base, outcome: "maybe", assessedOn: TODAY }), "validation");

    const grid = await sectionGrid(ta, sec.c1);
    expect(grid.canRecord).toBe(true);
    expect(grid.competencies.map((c) => c.id)).toEqual([comp.safety, comp.cable, comp.trade]);
    expect(grid.learners.map((l) => [l.person_id, l.competent])).toEqual([
      [learner.l1, 2],
      [learner.l2, 0],
    ]);
    expect(grid.outcomes.find((x) => x.person_id === learner.l1 && x.competency_id === comp.safety)?.outcome).toBe("competent");
    const rows = await systemQuery<{ n: number }>("select count(*)::int as n from competency_assessments where person_id=$1 and competency_id=$2", [learner.l1, comp.safety]);
    expect(rows[0].n).toBe(2);

    // A correction is a newer row; the earlier judgements remain.
    await recordOutcome(ta, { ...base, outcome: "not_yet_competent", evidence: "Re-assessed", assessedOn: TODAY });
    const p = await learnerProgress(ta, learner.l1);
    const safety = p.groups[0].competencies.find((c) => c.id === comp.safety)!;
    expect(safety.current?.outcome).toBe("not_yet_competent");
    expect(safety.history.map((h) => h.outcome)).toEqual(["not_yet_competent", "competent", "not_yet_competent"]);
    expect([p.groups[0].competent, p.groups[0].total]).toEqual([1, 3]);
    // Trainer B never taught l1.
    await expectCode(learnerProgress(tb, learner.l1), "not_found");
    expect((await competencySections(ta)).map((s) => s.id)).toEqual([sec.c1]);
  });

  it("learners see their own progress; guardians only with results permission", async () => {
    const l1 = await as("l1");
    const mine = await learnerProgress(l1, learner.l1);
    expect(mine.groups[0].total).toBe(3);
    await expectCode(learnerProgress(l1, learner.l2), "not_found");
    await expectCode(recordOutcome(l1, { sectionId: sec.c1, personId: learner.l1, competencyId: comp.cable, outcome: "competent", assessedOn: TODAY }), "not_found");
    const g = await as("guardian");
    expect((await learnerProgress(g, learner.l1)).groups[0].competent).toBe(1);
    await expectCode(learnerProgress(g, learner.l2), "not_found");
    await systemQuery("update guardian_links set can_view_results=false where student_person_id=$1", [learner.l1]);
    await expectCode(learnerProgress(await as("guardian"), learner.l1), "not_found");
    await systemQuery("update guardian_links set can_view_results=true where student_person_id=$1", [learner.l1]);
  });

  it("staff in scope view everything; directors may also record", async () => {
    const grid = await sectionGrid(o, sec.c2);
    expect(grid.canRecord).toBe(true);
    await recordOutcome(o, { sectionId: sec.c2, personId: learner.l3, competencyId: comp.cable, outcome: "competent", assessedOn: TODAY });
    expect((await learnerProgress(o, learner.l3)).groups[0].competent).toBe(1);
    expect((await competencySections(o)).length).toBe(2);
  });

  it("denies another institution's ids", async () => {
    const ta = await as("trainerA");
    await expectCode(recordOutcome(ta, { sectionId: other.sectionId, personId: other.personId, competencyId: other.competencyId, outcome: "competent", assessedOn: TODAY }), "not_found");
    await expectCode(recordOutcome(ta, { sectionId: sec.c1, personId: learner.l1, competencyId: other.competencyId, outcome: "competent", assessedOn: TODAY }), "validation");
    await expectCode(sectionGrid(o, other.sectionId), "not_found");
    await expectCode(learnerProgress(o, other.personId), "not_found");
    await expectCode(setCompetencyArchived(o, other.competencyId, true), "not_found");
  });

  it("is unavailable when the module is off", async () => {
    await systemQuery(`update institutions set modules = modules || '{"competencies": false}'::jsonb where slug='voc'`);
    const ta = await as("trainerA");
    await expectCode(sectionGrid(ta, sec.c1), "forbidden");
    await expectCode(recordOutcome(ta, { sectionId: sec.c1, personId: learner.l1, competencyId: comp.cable, outcome: "competent", assessedOn: TODAY }), "forbidden");
    await expectCode(learnerProgress(await as("l1"), learner.l1), "forbidden");
    await systemQuery(`update institutions set modules = modules || '{"competencies": true}'::jsonb where slug='voc'`);
  });
});
