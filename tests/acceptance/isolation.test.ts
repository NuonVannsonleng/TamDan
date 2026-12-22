// Spec 9 · Isolation: same student ID in two institutions; no reads or changes across institutions
// through a direct id, search, report or export; switching workspaces shows no old results;
// row-level security holds even for a query without a filter.
import { describe, it, expect, beforeAll } from "vitest";
import { systemQuery, tenantTx } from "@/server/db";
import { tryCtx } from "../helpers";
import { getStudent, updateStudent, listStudents, searchStudents, enroll, sectionRoster, listEnrollments, setStudentStatus } from "@/server/services/students";
import { getRegister, personAttendance, correctEntry, submitRegister } from "@/server/services/attendance";
import { classList, classListCsv, attendanceReport, attendanceReportCsv } from "@/server/services/reports";
import { getSection, listSections } from "@/server/services/academics";
import { listInbox, publishAnnouncement } from "@/server/services/announcements";
import { seeded, demoCtx, demoUser, personByNumber, sectionByName, sessionOf, codeOf, TODAY } from "./helpers";

describe("acceptance · isolation", () => {
  let sunriseS001: string, mekongS001: string, mekongEngA: string, sunrise7A: string;
  beforeAll(async () => {
    await seeded();
    sunriseS001 = await personByNumber("sunrise-demo", "S-001");
    mekongS001 = await personByNumber("mekong-demo", "S-001");
    mekongEngA = await sectionByName("mekong-demo", "ENG101 Section A");
    sunrise7A = await sectionByName("sunrise-demo", "Grade 7A");
  });

  it("both institutions use student ID S-001", async () => {
    const rows = await systemQuery<{ slug: string }>(
      "select i.slug from student_profiles sp join institutions i on i.id=sp.institution_id where sp.student_number='S-001' order by i.slug",
    );
    expect(rows.map((r) => r.slug)).toEqual(["mekong-demo", "sunrise-demo"]);
    expect(sunriseS001).not.toBe(mekongS001);
  });

  it("direct ids from another institution are not found (read and change)", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    expect((await getStudent(reg, sunriseS001)).student_number).toBe("S-001");
    expect(await codeOf(getStudent(reg, mekongS001))).toBe("not_found");
    expect(await codeOf(listEnrollments(reg, mekongS001))).toBe("not_found");
    expect(await codeOf(personAttendance(reg, mekongS001))).toBe("not_found");
    const campus = (await getStudent(reg, sunriseS001)).campus_id;
    expect(await codeOf(updateStudent(reg, mekongS001, { studentNumber: "S-001", displayName: "Hijacked", campusId: campus }))).toBe("not_found");
    expect(await codeOf(setStudentStatus(reg, mekongS001, { status: "withdrawn" }))).toBe("not_found");
    expect(await codeOf(enroll(reg, { personId: mekongS001, sectionId: sunrise7A, startDate: TODAY }))).toBe("not_found");
    expect(await codeOf(enroll(reg, { personId: sunriseS001, sectionId: mekongEngA, startDate: TODAY }))).toBe("not_found");
    expect(await codeOf(sectionRoster(reg, mekongEngA))).not.toBe("ok");
    const owner = await demoCtx("sunrise.owner", "sunrise-demo");
    expect(await codeOf(getSection(owner, mekongEngA))).toBe("not_found");
    // Mekong's record is unchanged.
    const [m] = await systemQuery<{ display_name: string; status: string }>(
      "select p.display_name, sp.status from people p join student_profiles sp on sp.person_id=p.id where p.id=$1",
      [mekongS001],
    );
    expect(m).toEqual({ display_name: "Rotha Demo", status: "active" });
  });

  it("registers, marks and corrections of another institution cannot be opened or changed", async () => {
    const piseth = await demoCtx("mekong.lecturer1", "mekong-demo");
    const s = await sessionOf(piseth, "ENG101 Section A");
    const reg = await getRegister(piseth, s.id);
    await submitRegister(piseth, { sessionId: s.id, baseVersion: 0, submitKey: "iso-submit-1", marks: reg.entries.map((e) => ({ personId: e.person_id, status: "present" })) });
    const entryId = (await getRegister(piseth, s.id)).entries[0].entry_id!;
    const sunriseOwner = await demoCtx("sunrise.owner", "sunrise-demo");
    expect(await codeOf(getRegister(sunriseOwner, s.id))).toBe("not_found");
    expect(await codeOf(correctEntry(sunriseOwner, { entryId, newStatus: "absent", reason: "cross-tenant attempt" }))).toBe("not_found");
    expect(await codeOf(submitRegister(sunriseOwner, { sessionId: s.id, baseVersion: 1, submitKey: "iso-submit-2", marks: [] }))).not.toBe("ok");
    expect((await getRegister(piseth, s.id)).entries.every((e) => e.status === "present")).toBe(true);
  });

  it("search finds only the caller's institution", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    expect((await listStudents(reg, { q: "Rotha" })).total).toBe(0);
    const s001 = await listStudents(reg, { q: "S-001" });
    expect(s001.rows.map((r) => r.display_name)).toEqual(["Chanthy Demo"]);
    expect((await searchStudents(reg, "Rotha")).total).toBe(0);
    const all = await listStudents(reg, { pageSize: 200 });
    expect(all.total).toBe(24);
  });

  it("reports and exports never include another institution's rows", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    expect(await codeOf(classList(reg, mekongEngA))).toBe("not_found");
    expect(await codeOf(classListCsv(reg, mekongEngA))).toBe("not_found");
    const rep = await attendanceReport(reg, { from: "2026-08-01", to: TODAY, sectionId: mekongEngA });
    expect(rep.rows).toEqual([]);
    const csv = await attendanceReportCsv(reg, { from: "2026-08-01", to: TODAY });
    expect(csv.csv).not.toContain("ENG101");
    const own = await classListCsv(reg, sunrise7A);
    expect(own.csv).not.toContain("Rotha");
  });

  it("switching workspaces: no context for an institution without membership; the other workspace shows only its own data", async () => {
    expect(await tryCtx(await demoUser("sunrise.registrar"), "mekong-demo", TODAY)).toBeNull();
    expect(await tryCtx(await demoUser("mekong.registrar"), "sunrise-demo", TODAY)).toBeNull();
    // Dara holds roles in both. Each context is built from that institution's records only.
    const atSunrise = await demoCtx("dara", "sunrise-demo");
    const atMekong = await demoCtx("dara", "mekong-demo");
    expect(atSunrise.institution.slug).toBe("sunrise-demo");
    expect(atMekong.teachingSectionIds).toEqual([]);
    expect(atMekong.guardianOf.map((g) => g.studentPersonId)).toEqual([mekongS001]);
    expect(atSunrise.guardianOf).toEqual([]);
    expect((await listSections(atSunrise)).map((s) => s.name)).toEqual(["Grade 7A"]);
    const s7a = await sessionOf(atSunrise, "Grade 7A");
    expect(await codeOf(getRegister(atMekong, s7a.id))).toBe("not_found");
    expect(await codeOf(getStudent(atSunrise, mekongS001))).toBe("not_found");
    // Inbox is per institution.
    const o = await demoCtx("sunrise.owner", "sunrise-demo");
    await publishAnnouncement(o, { title: "Sunrise only", body: "Staff meeting", audience: { roles: ["teacher"] }, publishKey: "iso-announce-1" });
    expect((await listInbox(atSunrise)).filter((i) => i.author !== null).map((i) => i.title)).toEqual(["Sunrise only"]); // demo notices have no author
    expect(await listInbox(atMekong)).toEqual([]);
  });

  it("row-level security: a tenant transaction sees and writes only its own institution", async () => {
    const [a] = await systemQuery<{ id: string }>("select id from institutions where slug='sunrise-demo'");
    const [b] = await systemQuery<{ id: string }>("select id from institutions where slug='mekong-demo'");
    const tables = [
      "campuses", "people", "memberships", "role_grants", "invitations", "audit_events", "student_profiles", "employee_profiles",
      "employee_campuses", "guardian_links", "academic_periods", "programs", "courses", "sections", "teaching_assignments",
      "enrollments", "meeting_rules", "class_sessions", "attendance_registers", "attendance_entries", "announcements", "inbox_items",
    ];
    await tenantTx({ institutionId: a.id, userId: null }, async (tx) => {
      for (const t of tables) {
        const other = await tx.query<{ n: number }>(`select count(*)::int as n from ${t} where institution_id=$1`, [b.id]);
        expect(other.rows[0].n, `${t} leaks rows of another institution`).toBe(0);
        const foreign = await tx.query<{ n: number }>(`select count(*)::int as n from ${t} where institution_id<>$1`, [a.id]);
        expect(foreign.rows[0].n, `${t} without filter`).toBe(0);
      }
      const insts = await tx.query<{ id: string }>("select id from institutions");
      expect(insts.rows.map((r) => r.id)).toEqual([a.id]);
    });
    // Mekong does have rows (the check above is meaningful).
    expect((await systemQuery<{ n: number }>("select count(*)::int as n from people where institution_id=$1", [b.id]))[0].n).toBeGreaterThan(5);
    // Writing a row for another institution is rejected by the policy.
    const write = tenantTx({ institutionId: a.id, userId: null }, (tx) => tx.query("insert into people (institution_id, display_name) values ($1,'Intruder')", [b.id]));
    await expect(write).rejects.toThrow(/row-level security/);
    const upd = await tenantTx({ institutionId: a.id, userId: null }, (tx) => tx.query<{ id: string }>("update people set display_name='x' where institution_id=$1 returning id", [b.id]));
    expect(upd.rows).toEqual([]);
  });
});
