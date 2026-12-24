// Spec 9 "Audience": a class announcement appears only for its audience; recipients never see
// who else received it; publishing is idempotent per publish key.
import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, makeInstitution, tokenOf, expectCode } from "./helpers";
import type { UserRow } from "@/server/services/accounts";
import type { WorkspaceCtx } from "@/server/access/context";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection, assignTeacher } from "@/server/services/academics";
import { createStudent, enroll, addGuardianLink, revokeGuardianLink } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { listCampuses, addCampus } from "@/server/services/campuses";
import { previewAudience, publishAnnouncement, listInbox, markRead, markAllRead, unreadCount, listPublished } from "@/server/services/announcements";

const TODAY = "2026-12-21";

async function join(o: WorkspaceCtx, slug: string, name: string, email: string, role: string, personId: string): Promise<UserRow> {
  const inv = await createInvitation(o, { email, role, personId });
  const u = await makeUser(name, email);
  await acceptInvitation(u, tokenOf(inv.link));
  return u;
}

describe("announcement audiences", () => {
  let o: WorkspaceCtx;
  const u: Record<string, UserRow> = {};
  let sec7A: string, sec7B: string, campus1: string, campus2: string, linkG1: string;

  beforeAll(async () => {
    await freshDb();
    const owner = await makeUser("Owner Aud");
    await makeInstitution(owner, "aud");
    o = await ctxFor(owner, "aud", TODAY);
    campus1 = (await listCampuses(o))[0].id;
    await addCampus(o, "North campus");
    campus2 = (await listCampuses(o)).find((c) => c.name === "North campus")!.id;
    sec7A = (await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: campus1 })).id;
    sec7B = (await createSection(o, { name: "Grade 7B", kind: "homeroom", campusId: campus1 })).id;
    const tA = await createEmployee(o, { employeeNumber: "E-1", displayName: "Teacher A", jobTitle: "Teacher", isEducator: true, campusIds: [campus1], email: "ta@example.test" });
    const tB = await createEmployee(o, { employeeNumber: "E-2", displayName: "Teacher B", jobTitle: "Teacher", isEducator: true, campusIds: [campus1], email: "tb@example.test" });
    const office = await createEmployee(o, { employeeNumber: "E-3", displayName: "Office North", jobTitle: "Clerk", campusIds: [campus2], email: "office@example.test" });
    await assignTeacher(o, { sectionId: sec7A, personId: tA.personId, startDate: "2026-09-01" });
    await assignTeacher(o, { sectionId: sec7B, personId: tB.personId, startDate: "2026-09-01" });
    const s1 = await createStudent(o, { studentNumber: "S-001", displayName: "Sokha One", campusId: campus1, birthDate: "2014-03-01" });
    const s2 = await createStudent(o, { studentNumber: "S-002", displayName: "Dara Two", campusId: campus1, birthDate: "2014-05-01" });
    await enroll(o, { personId: s1.personId, sectionId: sec7A, startDate: "2026-09-01" });
    await enroll(o, { personId: s2.personId, sectionId: sec7B, startDate: "2026-09-01" });
    const g1 = await addGuardianLink(o, { studentPersonId: s1.personId, name: "Guardian One", email: "g1@example.test" });
    const g2 = await addGuardianLink(o, { studentPersonId: s2.personId, name: "Guardian Two", email: "g2@example.test" });
    linkG1 = g1.id;
    u.tA = await join(o, "aud", "Teacher A", "ta@example.test", "teacher", tA.personId);
    u.tB = await join(o, "aud", "Teacher B", "tb@example.test", "teacher", tB.personId);
    u.office = await join(o, "aud", "Office North", "office@example.test", "staff", office.personId);
    u.s1 = await join(o, "aud", "Sokha One", "s1@example.test", "student", s1.personId);
    u.s2 = await join(o, "aud", "Dara Two", "s2@example.test", "student", s2.personId);
    u.g1 = await join(o, "aud", "Guardian One", "g1@example.test", "guardian", g1.guardianPersonId);
    u.g2 = await join(o, "aud", "Guardian Two", "g2@example.test", "guardian", g2.guardianPersonId);
  });

  const inboxTitles = async (who: UserRow) => (await listInbox(await ctxFor(who, "aud", TODAY))).map((i) => i.title);

  it("previews the recipient count for a class: its students, teachers and guardians only", async () => {
    expect((await previewAudience(o, { sectionIds: [sec7A] })).count).toBe(3);
    expect((await previewAudience(o, { sectionIds: [sec7A], roles: ["guardian"] })).count).toBe(1);
    expect((await previewAudience(o, { sectionIds: [sec7A, sec7B] })).count).toBe(6);
    // Sections take precedence over campuses.
    expect((await previewAudience(o, { sectionIds: [sec7A], campusIds: [campus2] })).count).toBe(3);
  });

  it("a class announcement reaches only that class", async () => {
    const r = await publishAnnouncement(o, { title: "7A field trip", body: "Bring water.", audience: { sectionIds: [sec7A] }, publishKey: "pk-7a-trip-0001" });
    expect(r.recipients).toBe(3);
    expect(await inboxTitles(u.s1)).toEqual(["7A field trip"]);
    expect(await inboxTitles(u.tA)).toEqual(["7A field trip"]);
    expect(await inboxTitles(u.g1)).toEqual(["7A field trip"]);
    expect(await inboxTitles(u.s2)).toEqual([]);
    expect(await inboxTitles(u.tB)).toEqual([]);
    expect(await inboxTitles(u.g2)).toEqual([]);
    expect(await inboxTitles(u.office)).toEqual([]);
    expect(await listInbox(o)).toEqual([]);
  });

  it("retrying with the same publish key does not duplicate", async () => {
    const again = await publishAnnouncement(o, { title: "7A field trip", body: "Bring water.", audience: { sectionIds: [sec7A] }, publishKey: "pk-7a-trip-0001" });
    expect(again.recipients).toBe(3);
    expect(await inboxTitles(u.s1)).toEqual(["7A field trip"]);
    expect((await listPublished(o)).filter((p) => p.title === "7A field trip")).toHaveLength(1);
  });

  it("recipients never see other recipients", async () => {
    const [item] = await listInbox(await ctxFor(u.s1, "aud", TODAY));
    expect(Object.keys(item).sort()).toEqual(["announcement_id", "author", "body", "id", "kind", "link_path", "published_at", "read_at", "title"]);
    expect(JSON.stringify(item)).not.toContain("Guardian One");
  });

  it("campus audience: campus staff and learners, not other campuses", async () => {
    expect((await previewAudience(o, { campusIds: [campus2] })).count).toBe(1); // Office North
    const r = await publishAnnouncement(o, { title: "North only", body: "Water off on Friday.", audience: { campusIds: [campus2] }, publishKey: "pk-north-0001" });
    expect(r.recipients).toBe(1);
    expect(await inboxTitles(u.office)).toEqual(["North only"]);
    expect(await inboxTitles(u.s1)).toEqual(["7A field trip"]);
  });

  it("role audience: whole institution filtered to a role", async () => {
    const r = await publishAnnouncement(o, { title: "Teachers meeting", body: "Room 3 at 15:00.", audience: { roles: ["teacher"] }, publishKey: "pk-teachers-0001" });
    expect(r.recipients).toBe(2);
    expect(await inboxTitles(u.tB)).toEqual(["Teachers meeting"]);
    expect(await inboxTitles(u.s2)).toEqual([]);
  });

  it("published list shows audience names and read counts, not recipients", async () => {
    const list = await listPublished(o);
    const trip = list.find((p) => p.title === "7A field trip")!;
    expect(trip.audienceLabels.sections).toEqual(["Grade 7A"]);
    expect(trip.recipient_count).toBe(3);
    expect(trip.read_count).toBe(0);
    const north = list.find((p) => p.title === "North only")!;
    expect(north.audienceLabels.campuses).toEqual(["North campus"]);
  });

  it("marking read is limited to the user's own items", async () => {
    const s1 = await ctxFor(u.s1, "aud", TODAY);
    const [item] = await listInbox(s1);
    expect(await unreadCount(s1)).toBe(1);
    await expectCode(markRead(await ctxFor(u.s2, "aud", TODAY), item.id), "not_found");
    await markRead(s1, item.id);
    expect(await unreadCount(s1)).toBe(0);
    expect((await listPublished(o)).find((p) => p.title === "7A field trip")!.read_count).toBe(1);
    const tB = await ctxFor(u.tB, "aud", TODAY);
    expect(await unreadCount(tB)).toBe(1);
    expect((await markAllRead(tB)).updated).toBe(1);
    expect(await unreadCount(tB)).toBe(0);
  });

  it("an adult learner's guardian needs the learner's authorisation to be in the audience", async () => {
    const adult = await createStudent(o, { studentNumber: "S-003", displayName: "Adult Three", campusId: campus1, birthDate: "2000-01-01" });
    await enroll(o, { personId: adult.personId, sectionId: sec7B, startDate: "2026-09-01" });
    const g3 = await addGuardianLink(o, { studentPersonId: adult.personId, name: "Guardian Three", email: "g3@example.test" });
    const inv = await createInvitation(o, { email: "g3@example.test", role: "guardian", personId: g3.guardianPersonId });
    await acceptInvitation(await makeUser("Guardian Three", "g3@example.test"), tokenOf(inv.link));
    expect((await previewAudience(o, { sectionIds: [sec7B], roles: ["guardian"] })).count).toBe(1); // Guardian Two only
    const g4 = await addGuardianLink(o, { studentPersonId: adult.personId, name: "Guardian Four", email: "g4@example.test", studentAuthorized: true });
    const inv4 = await createInvitation(o, { email: "g4@example.test", role: "guardian", personId: g4.guardianPersonId });
    await acceptInvitation(await makeUser("Guardian Four", "g4@example.test"), tokenOf(inv4.link));
    expect((await previewAudience(o, { sectionIds: [sec7B], roles: ["guardian"] })).count).toBe(2);
  });

  it("a revoked guardian link is no longer in the audience", async () => {
    await revokeGuardianLink(o, linkG1);
    expect((await previewAudience(o, { sectionIds: [sec7A] })).count).toBe(2);
  });

  it("only authorised staff can preview or publish; other institutions' classes are rejected", async () => {
    const t = await ctxFor(u.tA, "aud", TODAY);
    await expectCode(previewAudience(t, { sectionIds: [sec7A] }), "forbidden");
    await expectCode(publishAnnouncement(t, { title: "x", body: "y", audience: {}, publishKey: "pk-teacher-0001" }), "forbidden");
    await expectCode(listPublished(t), "forbidden");
    const other = await makeUser("Other Owner");
    await makeInstitution(other, "aud-other");
    const oo = await ctxFor(other, "aud-other", TODAY);
    await expectCode(previewAudience(oo, { sectionIds: [sec7A] }), "validation");
    expect((await listPublished(oo)).length).toBe(0);
  });
});
