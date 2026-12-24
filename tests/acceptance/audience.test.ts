// Spec 9 · Audience: a class announcement reaches only its audience and never shows the recipient
// list; printed and exported reports match the active filters, omit unauthorised fields and
// neutralise spreadsheet formulas.
import { describe, it, expect, beforeAll } from "vitest";
import { publishAnnouncement, previewAudience, listInbox } from "@/server/services/announcements";
import { classList, classListCsv, attendanceReport, attendanceReportCsv } from "@/server/services/reports";
import { getRegister, submitRegister } from "@/server/services/attendance";
import { createStudent, enroll } from "@/server/services/students";
import { listCampuses } from "@/server/services/campuses";
import { seeded, demoCtx, sectionByName, sessionOf, codeOf, TODAY } from "./helpers";
import { addDays } from "@/lib/dates";

const IN_7A = ["dara", "sunrise.student", "sunrise.guardian", "sunrise.teacher2"]; // teacher, learner, guardians of 7A learners
const OUT_7A = ["sunrise.owner", "sunrise.director", "sunrise.registrar", "sunrise.hr"];

describe("acceptance · audience and reports", () => {
  beforeAll(seeded);

  it("a class announcement appears only for its audience", async () => {
    const d = await demoCtx("sunrise.director", "sunrise-demo");
    const g7a = await sectionByName("sunrise-demo", "Grade 7A");
    const audience = { sectionIds: [g7a], campusIds: [], roles: [] };
    const preview = await previewAudience(d, audience);
    const pub = await publishAnnouncement(d, { title: "7A field trip", body: "Bring a hat.", audience, publishKey: "aud-7a-trip-1" });
    expect(pub.recipients).toBe(preview.count);
    expect(pub.recipients).toBe(IN_7A.length);
    // Retrying the publish does not duplicate.
    expect((await publishAnnouncement(d, { title: "7A field trip", body: "Bring a hat.", audience, publishKey: "aud-7a-trip-1" })).id).toBe(pub.id);
    for (const who of IN_7A) {
      // The demo seed also sends a "Results published" notice to one learner and guardian.
      const inbox = (await listInbox(await demoCtx(who, "sunrise-demo"))).filter((i) => i.author !== null);
      expect(inbox.map((i) => i.title), who).toEqual(["7A field trip"]);
      expect(Object.keys(inbox[0]).sort()).toEqual(["announcement_id", "author", "body", "id", "kind", "link_path", "published_at", "read_at", "title"]); // no recipient list
    }
    for (const who of OUT_7A) expect((await listInbox(await demoCtx(who, "sunrise-demo"))).filter((i) => i.author !== null), who).toEqual([]);
    expect(await listInbox(await demoCtx("dara", "mekong-demo"))).toEqual([]);
    // Role audience: teachers only.
    await publishAnnouncement(d, { title: "Teachers meeting", body: "Room 3", audience: { roles: ["teacher"] }, publishKey: "aud-teachers-1" });
    expect((await listInbox(await demoCtx("dara", "sunrise-demo"))).map((i) => i.title)).toContain("Teachers meeting");
    expect((await listInbox(await demoCtx("sunrise.guardian", "sunrise-demo"))).map((i) => i.title)).not.toContain("Teachers meeting");
    // Non-publishers cannot publish.
    expect(await codeOf(publishAnnouncement(await demoCtx("dara", "sunrise-demo"), { title: "x", body: "y", audience, publishKey: "aud-dara-1" }))).toBe("forbidden");
  });

  it("class list and its CSV match the filters and omit sensitive fields by default", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    const g7a = await sectionByName("sunrise-demo", "Grade 7A");
    const list = await classList(reg, g7a, { date: TODAY });
    expect(list.rows).toHaveLength(20);
    expect(list.columns).toEqual(["student_number", "display_name", "local_name", "latin_name", "status"]);
    expect(list.meta.filters).toMatchObject({ section: "Grade 7A", date: TODAY, sensitive: "no" });
    expect(list.meta.timezone).toBe("Asia/Phnom_Penh");
    // Date filter before the year started → empty roster.
    expect((await classList(reg, g7a, { date: "2026-08-15" })).rows).toHaveLength(0);
    // Sensitive columns only on request and only with permission.
    expect((await classList(reg, g7a, { includeSensitive: true })).columns).toContain("birth_date");
    const dara = await demoCtx("dara", "sunrise-demo");
    const teacherList = await classList(dara, g7a, { includeSensitive: true });
    expect(teacherList.columns).not.toContain("birth_date");
    expect(await codeOf(classListCsv(dara, g7a))).toBe("forbidden"); // no export permission
    const csv = await classListCsv(reg, g7a);
    expect(csv.csv).toContain("filter_section,Grade 7A");
    expect(csv.csv).toContain("time_zone,Asia/Phnom_Penh");
    expect(csv.csv).toContain("ចាន់ សុខា"); // Khmer survives export
    expect(csv.csv).not.toMatch(/birth_date|2013-0/);
  });

  it("attendance report and CSV respect date, section filters and neutralise formulas", async () => {
    const reg = await demoCtx("sunrise.registrar", "sunrise-demo");
    const owner = await demoCtx("sunrise.owner", "sunrise-demo");
    const [campus] = await listCampuses(owner);
    const g7a = await sectionByName("sunrise-demo", "Grade 7A");
    const evil = await createStudent(owner, { studentNumber: "S-099", displayName: '=HYPERLINK("http://x.test","click")', campusId: campus.id });
    await enroll(owner, { personId: evil.personId, sectionId: g7a, startDate: TODAY });
    const dara = await demoCtx("dara", "sunrise-demo");
    const s = await sessionOf(dara, "Grade 7A");
    const r = await getRegister(dara, s.id);
    await submitRegister(dara, { sessionId: s.id, baseVersion: 0, submitKey: "aud-7a-submit", marks: r.entries.map((e, i) => ({ personId: e.person_id, status: i === 0 ? "absent" : "present" })) });

    const today = await attendanceReport(reg, { from: TODAY, to: TODAY });
    expect(today.rows.map((x) => [x.section_name, x.attended, x.eligible])).toEqual([["Grade 7A", 20, 21]]);
    expect((await attendanceReport(reg, { from: addDays(TODAY, -7), to: addDays(TODAY, -1) })).rows).toEqual([]);
    const g7b = await sectionByName("sunrise-demo", "Grade 7B");
    expect((await attendanceReport(reg, { from: TODAY, to: TODAY, sectionId: g7b })).rows).toEqual([]);
    expect(await codeOf(attendanceReport(reg, { from: TODAY, to: addDays(TODAY, -1) }))).toBe("validation");
    const csv = await attendanceReportCsv(reg, { from: TODAY, to: TODAY });
    expect(csv.csv).toContain(`filter_from,${TODAY}`);
    expect(csv.csv).toContain("Grade 7A");

    const list = await classListCsv(reg, g7a);
    expect(list.csv).toContain(`"'=HYPERLINK(""http://x.test"",""click"")"`);
    expect(list.csv).not.toMatch(/(^|,)=HYPERLINK/m);
    // A teacher has no reports permission.
    expect(await codeOf(attendanceReport(dara, { from: TODAY, to: TODAY }))).toBe("forbidden");
  });
});
