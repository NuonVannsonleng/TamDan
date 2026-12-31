// Importing people: places in a class, classes with the same name, and campuses. Also the list of
// published news for someone who looks after one campus, and the institution's own names in the menu.
import { beforeAll, describe, expect, it } from "vitest";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";
import { systemQuery } from "@/server/db";
import type { WorkspaceCtx } from "@/server/access/context";
import { buildNav } from "@/server/nav";
import { createSection } from "@/server/services/academics";
import { listPublished, publishAnnouncement } from "@/server/services/announcements";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { commitImport, previewImport } from "@/server/services/imports";
import { updateInstitutionSettings } from "@/server/services/institutions";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import type { UserRow } from "@/server/services/accounts";
import { createStudent, enroll } from "@/server/services/students";

const TODAY = "2026-12-21";
let o: WorkspaceCtx, d: WorkspaceCtx, main: string, north: string;
let owner: UserRow;
let n = 0;
const student = async (campusId = main) => (await createStudent(o, { studentNumber: `P-${++n}`, displayName: `Place Holder ${n}`, campusId })).personId;
const inClass = async (sectionId: string) =>
  (await systemQuery<{ num: string }>("select sp.student_number as num from enrollments e join student_profiles sp on sp.person_id=e.person_id where e.section_id=$1 order by 1", [sectionId])).map((r) => r.num);
const csv = (head: string, ...rows: string[]) => [head, ...rows].join("\n");
const keys = (job: { rows: { messages: { key: string }[] }[] }) => job.rows.map((r) => r.messages.map((m) => m.key.replace("people.import.", "")).join());

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Import Owner");
  await makeInstitution(owner, "import-a");
  o = await ctxFor(owner, "import-a", TODAY);
  main = (await listCampuses(o))[0].id;
  north = (await addCampus(o, "North")).id;
  const u = await makeUser("North Director", "north.places@example.test");
  await acceptInvitation(u, tokenOf((await createInvitation(o, { email: "north.places@example.test", role: "director", campusId: north })).link));
  d = await ctxFor(u, "import-a", TODAY);
});

describe("places in a class", () => {
  it("warns before the import, and never puts more learners in a class than it holds", async () => {
    const { id } = await createSection(o, { name: "Room For Three", kind: "homeroom", campusId: main, capacity: 3 });
    await enroll(o, { personId: await student(), sectionId: id, startDate: TODAY });
    const file = csv("Student ID,Name,Class", "A-1,Ary One,Room For Three", "A-2,Bopha Two,room for three", "A-3,Chan Three,Room For Three", "A-4,Dany Four,");
    const job = await previewImport(o, "students", file);
    expect(job.rows.map((r) => r.status)).toEqual(["valid", "valid", "review", "valid"]);
    expect(keys(job)[2]).toBe("classFull");
    // Somebody takes a place between the check and the import.
    await enroll(o, { personId: await student(), sectionId: id, startDate: TODAY });
    const r = await commitImport(o, job.id, [1, 2, 3, 4]);
    expect(r).toMatchObject({ created: 4, skipped: [], unplaced: [{ row: 2, reason: "people.import.full" }, { row: 3, reason: "people.import.full" }] });
    expect(await inClass(id)).toEqual(["A-1", "P-1", "P-2"]);
  });

  it("two imports at the same moment share the places", async () => {
    const { id } = await createSection(o, { name: "Two Left", kind: "homeroom", campusId: main, capacity: 2 });
    const [a, b] = [await previewImport(o, "students", csv("Student ID,Name,Class", "B-1,Eng One,Two Left", "B-2,Fa Two,Two Left")), await previewImport(o, "students", csv("Student ID,Name,Class", "C-1,Ganna One,Two Left", "C-2,Heng Two,Two Left"))];
    const done = await Promise.all([commitImport(o, a.id, [1, 2]), commitImport(o, b.id, [1, 2])]);
    expect(done.map((x) => x.created)).toEqual([2, 2]);
    expect(done.flatMap((x) => x.unplaced)).toHaveLength(2);
    expect(await inClass(id)).toHaveLength(2);
  });

  it("means this year's class when an old one has the same name, and the learner's own campus", async () => {
    const old = await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: main, startDate: "2025-09-01", endDate: "2026-07-31" });
    const now = await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: main, startDate: "2026-09-01", endDate: "2027-07-31" });
    const far = await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: north, startDate: "2026-09-01", endDate: "2027-07-31" });
    const job = await previewImport(o, "students", csv("Student ID,Name,Class,Campus", "D-1,Ith One,Grade 7A,", "D-2,Jorani Two,Grade 7A,North"));
    await commitImport(o, job.id, [1, 2]);
    expect([await inClass(old.id), await inClass(now.id), await inClass(far.id)]).toEqual([[], ["D-1"], ["D-2"]]);
  });
});

describe("campuses", () => {
  it("someone who looks after one campus imports only there", async () => {
    await createSection(o, { name: "Main Only", kind: "homeroom", campusId: main });
    const s = await previewImport(d, "students", csv("Student ID,Name,Class,Campus", "E-1,Kanha One,,", "E-2,Leak Two,Main Only,North", "E-3,Maly Three,Grade 7A,North"));
    expect(s.rows.map((r) => r.status)).toEqual(["error", "error", "valid"]);
    expect(keys(s)).toEqual(["campusNotAllowed", "classNotAllowed", ""]);
    const e = await previewImport(d, "employees", csv("Employee ID,Name,Job title,Campus", "F-1,Nary One,Driver,", "F-2,Oudom Two,Driver,North"));
    expect(e.rows.map((r) => r.status)).toEqual(["error", "valid"]);
    await expectCode(commitImport(d, e.id, [1, 2]), "validation");
    expect(await commitImport(d, e.id, [2])).toMatchObject({ created: 1, skipped: [] });
  });

  it("the right is checked again when the import is saved", async () => {
    const job = await previewImport(o, "employees", csv("Employee ID,Name,Job title,Campus", "G-1,Phally One,Driver,", "G-2,Rith Two,Driver,North"));
    expect(await commitImport(d, job.id, [1, 2])).toMatchObject({ created: 1, skipped: [{ row: 1, reason: "people.import.campusNotAllowed" }] });
  });

  it("sees the news for that campus and for everyone, not for other campuses", async () => {
    const post = (title: string, audience: object) => publishAnnouncement(o, { title, body: "Text", audience: { campusIds: [], sectionIds: [], roles: [], ...audience }, publishKey: `places-${title.replace(/ /g, "-")}` });
    const [mainClass] = await systemQuery<{ id: string }>("select id from sections where name='Main Only'");
    const [northClass] = await systemQuery<{ id: string }>("select id from sections where name='Grade 7A' and campus_id=$1", [north]);
    await post("For everyone", {});
    await post("For main", { campusIds: [main] });
    await post("For north", { campusIds: [north] });
    await post("For both", { campusIds: [main, north] });
    await post("Class at main", { sectionIds: [mainClass.id] });
    await post("Class at north", { sectionIds: [northClass.id] });
    expect((await listPublished(d)).map((a) => a.title).sort()).toEqual(["Class at north", "For both", "For everyone", "For north"]);
    expect(await listPublished(o)).toHaveLength(6);
  });
});

describe("names in the menu", () => {
  const names = (c: WorkspaceCtx) => buildNav(c).groups.flatMap((g) => g.items).filter((i) => /\/(students|classes)$/.test(i.href)).map((i) => i.label ?? i.labelKey);
  it("follow the kind of institution and the institution's own words", async () => {
    expect(names(o)).toEqual(["nav.students", "nav.classes"]);
    expect(names({ ...o, institution: { ...o.institution, type: "vocational" } })).toEqual(["nav.trainees", "nav.cohorts"]);
    await updateInstitutionSettings(o, { labels: { student: "Pupil", students: "Pupils", classes: " " } });
    const again = await ctxFor(owner, "import-a", TODAY);
    expect(names(again)).toEqual(["Pupils", "nav.classes"]);
  });
});
