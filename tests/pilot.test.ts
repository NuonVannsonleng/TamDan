// A small school starts with the basics, and the operator sees counts of how it goes.
import { beforeAll, describe, expect, it } from "vitest";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { buildNav } from "@/server/nav";
import { systemQuery } from "@/server/db";
import { addHoliday, addMeetingRule, createSection } from "@/server/services/academics";
import type { UserRow } from "@/server/services/accounts";
import { sessionsOn } from "@/server/services/attendance";
import { listCampuses } from "@/server/services/campuses";
import { updateInstitutionSettings } from "@/server/services/institutions";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { schoolProgress } from "@/server/services/pilot";
import { createStudent, enroll } from "@/server/services/students";
import { BASIC_MODULES, CORE_MODULES, MODULE_REQUIRES, MODULES } from "@/lib/templates";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const WED = "2026-12-23";
let owner: UserRow;
let operator: UserRow;
let school: WorkspaceCtx;

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Pilot Owner");
  operator = { ...(await makeUser("Pilot Operator")), is_platform_operator: true };
  await makeInstitution(owner, "pilot");
  await makeInstitution(owner, "pilot-other");
  school = await ctxFor(owner, "pilot", WED);
});

describe("only the basics", () => {
  it("is part of every plan and needs nothing that is switched off", () => {
    for (const m of BASIC_MODULES) {
      expect(CORE_MODULES).toContain(m);
      for (const needed of MODULE_REQUIRES[m] ?? []) expect(BASIC_MODULES, m).toContain(needed);
    }
  });
  it("leaves a short menu with working pages", async () => {
    await updateInstitutionSettings(school, { modules: Object.fromEntries(MODULES.map((m) => [m, BASIC_MODULES.includes(m)])) });
    school = await ctxFor(owner, "pilot", WED);
    const paths = buildNav(school).groups.flatMap((g) => g.items.map((i) => i.href.replace("/w/pilot", "")));
    for (const p of ["/students", "/timetable", "/classes", "/attendance", "/announcements"]) expect(paths).toContain(p);
    expect(paths.filter((p) => /gradebook|assignments|progression|finance|library|leave|competencies|registration|events/.test(p))).toEqual([]);
  });
});

describe("how the school is doing", () => {
  it("is for the operator only", async () => {
    await expectCode(schoolProgress(owner, school.institution.id), "forbidden");
    await expectCode(schoolProgress(null, school.institution.id), "forbidden");
    await expectCode(schoolProgress(operator, "00000000-0000-4000-8000-000000000000"), "not_found");
  });

  it("counts people, classes and registers, and names nobody", async () => {
    const early = await ctxFor(owner, "pilot", "2026-12-01");
    const [campus] = await listCampuses(school);
    const sec = await createSection(early, { name: "Secret Class", kind: "homeroom", campusId: campus.id });
    for (const weekday of [1, 3, 5]) await addMeetingRule(early, { sectionId: sec.id, weekday, startTime: "07:30", endTime: "08:00" });
    // A holiday of another school changes nothing here.
    await addHoliday(await ctxFor(owner, "pilot-other", WED), { date: "2026-12-16", name: "Elsewhere" });
    const s = await createStudent(school, { studentNumber: "P-1", displayName: "Hidden Pupil", campusId: campus.id });
    await enroll(school, { personId: s.personId, sectionId: sec.id, startDate: "2026-12-01" });

    const t = await makeUser("Quiet Teacher");
    await acceptInvitation(t, tokenOf((await createInvitation(school, { email: t.email, displayName: "Quiet Teacher", role: "teacher" })).link));
    await createInvitation(school, { email: "later@example.test", displayName: "Later Teacher", role: "teacher" });

    const [today] = await sessionsOn(school, WED);
    await ctxTx(school, (tx) =>
      tx.query("insert into attendance_registers (institution_id, session_id, status, submitted_at) values ($1,$2,'submitted',now())", [school.institution.id, today.id]),
    );
    const p = await schoolProgress(operator, school.institution.id, { today: WED });
    expect(p.members).toEqual([{ role: "owner", n: 1 }, { role: "teacher", n: 1 }]);
    expect(p.waitingInvitations).toBe(1);
    expect(p.setupDone).toBe(false);
    expect(p.weeks.map((w) => w.starts)).toEqual(["2026-12-21", "2026-12-14", "2026-12-07", "2026-11-30"]);
    // Monday counts although nobody opened it. Friday hasn't come yet.
    expect(p.weeks[0]).toEqual({ starts: "2026-12-21", classes: 2, registers: 1, news: 0 });
    expect(p.weeks[1].classes).toBe(3);
    expect(JSON.stringify(p)).not.toMatch(/Secret|Hidden|Quiet|Later|@/);

    const [other] = await systemQuery<{ id: string }>("select id from institutions where slug='pilot-other'");
    const q = await schoolProgress(operator, other.id, { today: WED });
    expect(q.weeks.every((w) => w.classes + w.registers + w.news === 0)).toBe(true);
    expect(q.members).toEqual([{ role: "owner", n: 1 }]);
  });
});
