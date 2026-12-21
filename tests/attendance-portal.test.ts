import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection, addMeetingRule, assignTeacher } from "@/server/services/academics";
import { createStudent, enroll } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import {
  sessionsOn,
  getRegister,
  saveDraft,
  submitRegister,
  registerState,
  myPendingRegisters,
  classAssigners,
  computeRate,
  formatRate,
  personAttendance,
} from "@/server/services/attendance";
import { directorDashboard } from "@/server/services/dashboard";
import { listCampuses } from "@/server/services/campuses";
import { liveRate, pct } from "@/app/w/[slug]/attendance/rate";

const MON = "2026-12-21";
const WED = "2026-12-23";

describe("browser-side live totals", () => {
  it("match the server formula exactly", () => {
    const cases: (("present" | "late" | "absent" | "excused") | null)[][] = [
      [...Array(16).fill("present"), "late", "late", "absent", "excused"],
      ["excused", "excused"],
      [],
      ["present", null, "absent"],
      ["late", "absent", "absent"],
    ];
    for (const c of cases) {
      const a = liveRate(c);
      const b = computeRate(c);
      expect([a.attended, a.eligible, a.unmarked, pct(a.rate)]).toEqual([b.attended, b.eligible, b.unmarked, formatRate(b)]);
    }
    expect(pct(liveRate([...Array(16).fill("present"), "late", "late", "absent", "excused"]).rate)).toBe("94.7%");
  });
});

describe("daily operations portals", () => {
  beforeAll(freshDb);

  it("teacher pending registers, assigners, lost-response check, excused-only and dashboard empty states", async () => {
    const owner = await makeUser("Owner Dara");
    await makeInstitution(owner, "ops");
    const o = await ctxFor(owner, "ops", WED);
    // The schedule is set up earlier in the term (meeting rules are valid from their creation date).
    const early = await ctxFor(owner, "ops", "2026-12-01");
    const [campus] = await listCampuses(o);
    const sec = await createSection(early, { name: "Grade 8A", kind: "homeroom", campusId: campus.id });
    await addMeetingRule(early, { sectionId: sec.id, weekday: 1, startTime: "07:30", endTime: "08:00" });
    await addMeetingRule(early, { sectionId: sec.id, weekday: 3, startTime: "07:30", endTime: "08:00" });
    const emp = await createEmployee(o, { employeeNumber: "E-9", displayName: "Teacher Sok", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "sok@example.test" });
    const emp2 = await createEmployee(o, { employeeNumber: "E-10", displayName: "Teacher Nary", jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email: "nary@example.test" });
    await assignTeacher(o, { sectionId: sec.id, personId: emp.personId, startDate: "2026-09-01" });
    const learners: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const s = await createStudent(o, { studentNumber: `P-${i}`, displayName: `Pupil ${i}`, localName: i === 1 ? "សុខា" : undefined, campusId: campus.id });
      await enroll(o, { personId: s.personId, sectionId: sec.id, startDate: "2026-09-01" });
      learners.push(s.personId);
    }
    const teacher = await makeUser("Teacher Sok", "sok@example.test");
    await acceptInvitation(teacher, tokenOf((await createInvitation(o, { email: "sok@example.test", role: "teacher", personId: emp.personId })).link));
    const idle = await makeUser("Teacher Nary", "nary@example.test");
    await acceptInvitation(idle, tokenOf((await createInvitation(o, { email: "nary@example.test", role: "teacher", personId: emp2.personId })).link));

    const t = await ctxFor(teacher, "ops", WED);
    // Monday's register was never submitted → pending this week; today's class is listed separately.
    const pending = await myPendingRegisters(t, MON, "2026-12-22");
    expect(pending.map((p) => p.date)).toEqual([MON]);
    // Never returns future dates.
    expect(await myPendingRegisters(t, "2026-12-24", "2026-12-31")).toEqual([]);

    // A teacher with no classes is told who can assign them.
    const n = await ctxFor(idle, "ops", WED);
    expect(n.teachingSectionIds).toEqual([]);
    expect(await sessionsOn(n, WED, { mine: true })).toEqual([]);
    expect(await myPendingRegisters(n, MON, WED)).toEqual([]);
    const who = await classAssigners(n);
    expect(who.map((w) => w.name)).toEqual(["Owner Dara"]);
    expect(who[0].roles).toContain("owner");

    // Register starts unmarked; local (Khmer) name is shown.
    const [today] = await sessionsOn(t, WED, { mine: true });
    const reg = await getRegister(t, today.id);
    expect(reg.entries.every((e) => e.status === null)).toBe(true);
    expect(reg.entries.some((e) => e.local_name === "សុខា")).toBe(true);

    // Dashboard before any submission: "No submitted records" (submittedRegisters = 0), drafts don't count.
    await saveDraft(t, { sessionId: today.id, baseVersion: 0, marks: learners.map((p) => ({ personId: p, status: "absent" })) });
    let dash = await directorDashboard(o, WED);
    expect(dash.attendance.all.submittedRegisters).toBe(0);
    expect(dash.attendance.all.absent).toBe(0);
    expect(dash.today.drafts).toBe(1);
    expect(dash.today.missing).toHaveLength(1);

    // Lost response after submit: registerState shows the server saved it with our key → no resubmission needed.
    const key = "lost-response-key-1";
    await submitRegister(t, { sessionId: today.id, baseVersion: 1, submitKey: key, marks: learners.map((p) => ({ personId: p, status: "excused" })) });
    const st = await registerState(t, today.id);
    expect(st.status).toBe("submitted");
    expect(st.submit_key).toBe(key);
    // A different device submitting afterwards gets a conflict carrying the server's marks.
    const c = (await expectCode(submitRegister(t, { sessionId: today.id, baseVersion: 1, submitKey: "other-device-key", marks: learners.map((p) => ({ personId: p, status: "present" })) }), "conflict")) as {
      data: { server: { status: string; entries: { status: string }[] } };
    };
    expect(c.data.server.status).toBe("submitted");
    expect(c.data.server.entries.every((e) => e.status === "excused")).toBe(true);

    // All submitted marks excused: "No eligible attendance marks" (submitted > 0, eligible = 0).
    dash = await directorDashboard(o, WED);
    expect(dash.attendance.daily.submittedRegisters).toBe(1);
    expect(dash.attendance.daily.eligible).toBe(0);
    expect(dash.attendance.daily.rate).toBeNull();
    expect(dash.attendance.sessions.submittedRegisters).toBe(0);
    expect(dash.today.submitted).toBe(1);

    // Student-facing history includes only submitted marks.
    const hist = await personAttendance(o, learners[0]);
    expect(hist.rows).toHaveLength(1);
    expect(hist.rows[0].status).toBe("excused");

    // Monday is still pending (an unsubmitted class is never counted as absent).
    expect((await myPendingRegisters(t, MON, WED)).map((p) => p.date)).toEqual([MON]);
  });
});
