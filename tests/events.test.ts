// Events: publishing, audience visibility, registration with a waiting list, notices and attendance.
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { createInvitation, acceptInvitation } from "@/server/services/invitations";
import { createSection } from "@/server/services/academics";
import { createStudent, enroll, addGuardianLink } from "@/server/services/students";
import { createEmployee } from "@/server/services/employees";
import { listCampuses, addCampus } from "@/server/services/campuses";
import { listInbox } from "@/server/services/announcements";
import { addDays } from "@/lib/dates";
import { messagesFor } from "@/lib/messages";
import {
  cancelEvent,
  cancelRegistration,
  cancelRegistrationFor,
  createEvent,
  eventAudienceOptions,
  getEvent,
  listEvents,
  listParticipants,
  markEventAttendance,
  participantsCsv,
  previewEventAudience,
  publishEvent,
  registerForEvent,
  registerPerson,
  updateEvent,
} from "@/server/services/events";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const TODAY = "2026-12-21";
const SOON = "2026-12-28";
let o: WorkspaceCtx;
let b: WorkspaceCtx;
let north: WorkspaceCtx;
let campus1: string, campus2: string, sec7A: string, sec7B: string, secN: string;
const u: Record<string, UserRow> = {};
const p: Record<string, string> = {};

async function join(name: string, role: string, personId: string | null, campusId: string | null = null): Promise<UserRow> {
  const email = `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`;
  const inv = await createInvitation(o, { email, role, personId, campusId });
  const user = await makeUser(name, email);
  await acceptInvitation(user, tokenOf(inv.link));
  return user;
}
const as = (who: string, today = TODAY) => ctxFor(u[who], "evt", today);
const at = (ctx: WorkspaceCtx, today: string): WorkspaceCtx => ({ ...ctx, today });
const base = (over: Record<string, unknown> = {}) => ({
  requestKey: randomUUID(),
  title: "Science day",
  description: "Bring a notebook.",
  location: "Main hall",
  campusId: "",
  startDate: SOON,
  startTime: "",
  endDate: "",
  endTime: "",
  audience: { campusIds: [], sectionIds: [], roles: [] },
  registration: "none",
  capacity: "",
  closesOn: "",
  ...over,
});
async function published(over: Record<string, unknown> = {}, ctx = o) {
  const { id } = await createEvent(ctx, base(over));
  await publishEvent(ctx, { eventId: id, version: 1 });
  return id;
}
const edit = async (id: string, over: Record<string, unknown>, ctx = o) => {
  const e = await getEvent(ctx, id);
  return updateEvent(ctx, {
    ...base(),
    title: e.title,
    description: e.description,
    location: e.location,
    campusId: e.manage!.campus_id,
    startDate: e.start_date,
    startTime: e.start_time,
    endDate: e.end_date,
    endTime: e.end_time,
    audience: e.manage!.audience,
    registration: e.registration,
    capacity: e.capacity,
    closesOn: e.registration_closes_on,
    eventId: id,
    version: e.manage!.version,
    ...over,
  });
};
/** Notices about one event in someone's inbox, by template. */
const notices = async (who: string, id: string) =>
  (
    await systemQuery<{ k: string }>(
      "select a.template_key as k from inbox_items i join announcements a on a.id=i.announcement_id where i.user_id=$1 and a.link_path=$2 order by a.published_at, a.template_key",
      [u[who].id, `/events/${id}`],
    )
  ).map((r) => r.k.replace("events.notice.", ""));
const names = async (id: string, filter: "registered" | "waitlisted" | "cancelled" = "registered") => (await listParticipants(o, id, { filter })).rows.map((r) => r.display_name);

beforeAll(async () => {
  await freshDb();
  const owner = await makeUser("Owner Ev");
  const ownerB = await makeUser("Owner Other");
  await makeInstitution(owner, "evt");
  await makeInstitution(ownerB, "evt-other");
  await systemQuery(`update institutions set modules = modules || '{"events": true}'::jsonb`);
  o = await ctxFor(owner, "evt", TODAY);
  b = await ctxFor(ownerB, "evt-other", TODAY);
  campus1 = (await listCampuses(o))[0].id;
  await addCampus(o, "North campus");
  campus2 = (await listCampuses(o)).find((c) => c.name === "North campus")!.id;
  sec7A = (await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: campus1 })).id;
  sec7B = (await createSection(o, { name: "Grade 7B", kind: "homeroom", campusId: campus1 })).id;
  secN = (await createSection(o, { name: "North 1", kind: "homeroom", campusId: campus2 })).id;
  for (const [i, [key, name, campus, section]] of (
    [
      ["s1", "Ana One", campus1, sec7A],
      ["s2", "Ben Two", campus1, sec7A],
      ["s3", "Cam Three", campus1, sec7B],
      ["s4", "Dee Four", campus1, sec7B],
      ["n1", "Nia North", campus2, secN],
    ] as const
  ).entries()) {
    p[key] = (await createStudent(o, { studentNumber: `S-${i + 1}`, displayName: name, campusId: campus, birthDate: "2014-03-01" })).personId;
    await enroll(o, { personId: p[key], sectionId: section, startDate: "2026-09-01" });
    u[key] = await join(name, "student", p[key]);
  }
  p.t1 = (await createEmployee(o, { employeeNumber: "E-1", displayName: "=Tess Clerk", jobTitle: "Clerk", campusIds: [campus1], email: "", startDate: "2026-01-01" })).personId;
  u.t1 = await join("Tess Clerk", "staff", p.t1);
  const g = await addGuardianLink(o, { studentPersonId: p.s1, name: "Gia Guardian", email: "gia.guardian@example.test" });
  await addGuardianLink(o, { studentPersonId: p.s3, guardianPersonId: g.guardianPersonId });
  u.g1 = await join("Gia Guardian", "guardian", g.guardianPersonId);
  u.north = await join("Norin Services", "services_officer", null, campus2);
  north = await as("north");
});

describe("drafts and publishing", () => {
  it("a draft is for managers only, and saving twice makes one", async () => {
    const input = base({ title: "Draft only" });
    const first = await createEvent(o, input);
    expect(await createEvent(o, input)).toEqual(first);
    await expectCode(createEvent(o, { ...input, title: "Something else" }), "conflict");
    expect((await listEvents(o, { view: "drafts" })).rows.map((r) => r.id)).toContain(first.id);
    await expectCode(getEvent(await as("s1"), first.id), "not_found");
    await expectCode(registerForEvent(await as("s1"), { eventId: first.id }), "not_found");
    expect((await listEvents(await as("s1"), { view: "drafts" })).rows).toEqual([]);
  });

  it("checks dates, times and unknown ids", async () => {
    const fields = async (over: Record<string, unknown>) => ((await expectCode(createEvent(o, base(over)), "validation")) as { fields: Record<string, string> }).fields;
    expect(await fields({ title: " " })).toEqual({ title: "v.required" });
    expect(await fields({ startDate: "2026-13-40" })).toEqual({ startDate: "v.date" });
    expect(await fields({ endDate: TODAY })).toEqual({ endDate: "v.dateOrder" });
    expect(await fields({ startTime: "10:00", endTime: "09:00" })).toEqual({ endTime: "v.timeOrder" });
    expect(await fields({ endTime: "09:00" })).toEqual({ startTime: "events.error.startTimeFirst" });
    expect(await fields({ registration: "open", closesOn: "2026-12-29" })).toEqual({ closesOn: "events.error.closesAfterStart" });
    expect(await fields({ registration: "open", capacity: "0" })).toEqual({ capacity: "v.invalid" });
    const [cb] = await listCampuses(b);
    expect(await fields({ campusId: cb.id })).toEqual({ campusId: "v.invalid" });
    expect(await fields({ audience: { campusIds: [cb.id], sectionIds: [], roles: [] } })).toEqual({ audience: "v.invalid" });
  });

  it("tells the audience once, and only the audience can open it", async () => {
    const audience = { campusIds: [], sectionIds: [sec7A], roles: [] };
    expect(await previewEventAudience(o, audience)).toEqual({ count: 3 }); // two learners and a guardian
    const { id } = await createEvent(o, base({ audience }));
    await expectCode(publishEvent(o, { eventId: id, version: 9 }), "conflict");
    expect(await publishEvent(o, { eventId: id, version: 1 })).toEqual({ id, recipients: 3 });
    await publishEvent(o, { eventId: id, version: 1 });
    for (const who of ["s1", "s2", "g1"]) {
      expect(await notices(who, id)).toEqual(["published"]);
      expect((await getEvent(await as(who), id)).title).toBe("Science day");
      expect((await listEvents(await as(who))).rows.map((r) => r.id)).toContain(id);
    }
    for (const who of ["s3", "n1", "t1", "north"]) {
      expect(await notices(who, id)).toEqual([]);
      await expectCode(getEvent(await as(who), id), "not_found");
      expect((await listEvents(await as(who))).rows.map((r) => r.id)).not.toContain(id);
    }
    const [item] = await listInbox(await as("s1"), "en");
    expect(item.title).toContain("Science day");
    expect(item.link_path).toBe(`/events/${id}`);
  });

  it("a past event moves to the past list, and can't be published late", async () => {
    const id = await published({ title: "Yesterday's news" });
    const later = addDays(SOON, 1);
    expect((await listEvents(await as("s2", later), { view: "past" })).rows.map((r) => r.id)).toContain(id);
    expect((await listEvents(await as("s2", later))).rows.map((r) => r.id)).not.toContain(id);
    await expectCode(cancelEvent(at(o, later), { eventId: id, reason: "Too late" }), "conflict");
    const draft = await createEvent(o, base());
    await expectCode(publishEvent(at(o, later), { eventId: draft.id, version: 1 }), "conflict");
  });
});

describe("changes and cancelling", () => {
  it("a new date, time or place is announced once per change; other edits are quiet", async () => {
    const id = await published({ audience: { campusIds: [], sectionIds: [sec7B], roles: ["student"] } });
    expect(await edit(id, { description: "Bring water too." })).toMatchObject({ version: 3, notified: 0 });
    expect(await notices("s3", id)).toEqual(["published"]);
    const change = { ...base(), audience: { campusIds: [], sectionIds: [sec7B], roles: ["student"] }, description: "Bring water too.", location: "Library", eventId: id, version: 3 };
    expect(await updateEvent(o, change)).toMatchObject({ version: 4, notified: 2 });
    // The answer was lost and the same form is sent again.
    expect(await updateEvent(o, change)).toMatchObject({ version: 4, notified: 0 });
    await expectCode(updateEvent(o, { ...change, location: "Garden" }), "conflict");
    await edit(id, { startTime: "09:00", endTime: "11:00" });
    expect(await notices("s3", id)).toEqual(["published", "changed", "changed"]);
    expect(await notices("s1", id)).toEqual([]);
  });

  it("cancelling needs a reason, is announced once and stays visible as cancelled", async () => {
    const id = await published({ audience: { campusIds: [], sectionIds: [sec7B], roles: [] } });
    await expectCode(cancelEvent(o, { eventId: id, reason: "  " }), "validation");
    await cancelEvent(o, { eventId: id, reason: "Storm warning" });
    expect((await cancelEvent(o, { eventId: id, reason: "Storm warning" })).notified).toBe(0);
    expect(await notices("s4", id)).toEqual(["published", "cancelled"]);
    expect(await getEvent(await as("s4"), id)).toMatchObject({ status: "cancelled", cancel_reason: "Storm warning", manage: null });
    await expectCode(edit(id, { title: "Back again" }), "conflict");
    await expectCode(publishEvent(o, { eventId: id, version: 3 }), "conflict");
    const draft = await createEvent(o, base({ title: "Never mind" }));
    expect((await cancelEvent(o, { eventId: draft.id, reason: "Duplicate" })).notified).toBe(0);
    await expectCode(getEvent(await as("s4"), draft.id), "not_found");
  });

  it("with registration on, changes go to the people registered or waiting and their guardians", async () => {
    const id = await published({ registration: "open", capacity: "1" });
    await registerForEvent(await as("s1"), { eventId: id });
    await registerForEvent(await as("s4"), { eventId: id });
    await edit(id, { location: "Gym" });
    await cancelEvent(o, { eventId: id, reason: "No teacher" });
    expect((await notices("s1", id)).filter((n) => n !== "published").sort()).toEqual(["cancelled", "changed"]);
    expect((await notices("g1", id)).filter((n) => n !== "published").sort()).toEqual(["cancelled", "changed"]);
    expect((await notices("s4", id)).filter((n) => n !== "published").sort()).toEqual(["cancelled", "changed"]);
    expect(await notices("s2", id)).toEqual(["published"]);
  });
});

describe("registration", () => {
  it("when full, people wait in order and the first in line moves up and is told", async () => {
    const id = await published({ registration: "open", capacity: "1" });
    expect(await registerForEvent(await as("s1"), { eventId: id })).toEqual({ status: "registered", already: false });
    expect(await registerForEvent(await as("s1"), { eventId: id })).toEqual({ status: "registered", already: true });
    expect((await registerForEvent(await as("s2"), { eventId: id })).status).toBe("waitlisted");
    expect((await registerForEvent(await as("s3"), { eventId: id })).status).toBe("waitlisted");
    expect((await registerForEvent(await as("t1"), { eventId: id })).status).toBe("waitlisted");
    // Leaving the line and coming back means the end of the line.
    await cancelRegistration(await as("s2"), { eventId: id });
    await registerForEvent(await as("s2"), { eventId: id });
    expect(await names(id, "waitlisted")).toEqual(["Cam Three", "=Tess Clerk", "Ben Two"]);
    expect((await getEvent(await as("s2"), id)).people[0]).toMatchObject({ status: "waitlisted", position: 3 });

    expect(await cancelRegistration(await as("s1"), { eventId: id })).toEqual({ promoted: 1 });
    expect(await cancelRegistration(await as("s1"), { eventId: id })).toEqual({ promoted: 0 });
    expect(await names(id)).toEqual(["Cam Three"]);
    expect(await notices("s3", id)).toContain("place");
    expect(await notices("g1", id)).toContain("place"); // guardian of Cam Three
    expect(await notices("t1", id)).not.toContain("place");

    expect(await edit(id, { capacity: "2" })).toMatchObject({ promoted: 1, notified: 0 });
    expect((await names(id)).sort()).toEqual(["=Tess Clerk", "Cam Three"]);
    await expectCode(edit(id, { capacity: "1" }), "validation");
    await expectCode(edit(id, { registration: "none" }), "validation");
    expect(await edit(id, { capacity: "" })).toMatchObject({ promoted: 1 });
    expect(await names(id, "waitlisted")).toEqual([]);
  });

  it("two people registering at the same moment can't share the last place", async () => {
    const id = await published({ registration: "open", capacity: "2" });
    const ctxs = await Promise.all(["s1", "s2", "s3", "s4", "t1"].map((w) => as(w)));
    const res = await Promise.all(ctxs.map((c) => registerForEvent(c, { eventId: id })));
    expect(res.filter((r) => r.status === "registered")).toHaveLength(2);
    expect(res.filter((r) => r.status === "waitlisted")).toHaveLength(3);
  });

  it("people see free places and themselves, never the others", async () => {
    const id = await published({ registration: "open", capacity: "3" });
    await registerForEvent(await as("s1"), { eventId: id });
    await registerForEvent(await as("s3"), { eventId: id });
    const seen = await getEvent(await as("s2"), id);
    expect(seen).toMatchObject({ free_places: 1, manage: null, mine: [] });
    expect(seen.people.map((x) => x.name)).toEqual(["Ben Two"]);
    expect(JSON.stringify([seen, await listEvents(await as("s2"))])).not.toMatch(/Ana One|Cam Three/);
    await expectCode(listParticipants(await as("s2"), id), "forbidden");
    await expectCode(participantsCsv(await as("s2"), id), "forbidden");
  });

  it("a guardian registers a linked learner who is invited, and nobody else", async () => {
    const id = await published({ registration: "open", audience: { campusIds: [], sectionIds: [sec7A], roles: [] } });
    const g = await as("g1");
    expect((await getEvent(g, id)).people.map((x) => x.name)).toEqual(["Ana One"]);
    await registerForEvent(g, { eventId: id, personId: p.s1 });
    expect((await getEvent(await as("s1"), id)).mine).toMatchObject([{ status: "registered" }]);
    await expectCode(registerForEvent(g, { eventId: id, personId: p.s3 }), "conflict"); // linked, but in 7B
    await expectCode(registerForEvent(g, { eventId: id, personId: p.s2 }), "not_found");
    await expectCode(registerForEvent(g, { eventId: id }), "conflict"); // no learner or employee record
    await expectCode(cancelRegistration(await as("s2"), { eventId: id, personId: p.s1 }), "not_found");
    await cancelRegistration(g, { eventId: id, personId: p.s1 });
    await systemQuery("update guardian_links set can_view_announcements=false where student_person_id=$1", [p.s1]);
    await expectCode(registerForEvent(await as("g1"), { eventId: id, personId: p.s1 }), "not_found");
    await systemQuery("update guardian_links set can_view_announcements=true where student_person_id=$1", [p.s1]);
    // Parents' evening: guardians are invited, the learner is who they register.
    const evening = await published({ registration: "open", audience: { campusIds: [], sectionIds: [], roles: ["guardian"] } });
    expect((await registerForEvent(await as("g1"), { eventId: evening, personId: p.s1 })).status).toBe("registered");
  });

  it("a manager registers anyone in scope, who can then open the event", async () => {
    const id = await published({ registration: "open", audience: { campusIds: [], sectionIds: [sec7A], roles: [] } });
    await expectCode(registerPerson(o, { eventId: id, personId: "" }), "validation");
    await registerPerson(o, { eventId: id, personId: p.n1 });
    expect((await getEvent(await as("n1"), id)).mine).toMatchObject([{ status: "registered" }]);
    const [row] = (await listParticipants(o, id)).rows;
    expect(row).toMatchObject({ display_name: "Nia North", number: "S-5", detail: "North 1", attended: null });
    await cancelRegistrationFor(o, { eventId: id, registrationId: row.id });
    await expectCode(getEvent(await as("n1"), id), "not_found");
    await expectCode(registerPerson(await as("s1"), { eventId: id, personId: p.s2 }), "forbidden");
  });

  it("closes on its closing date and when the event starts", async () => {
    const id = await published({ registration: "open", closesOn: "2026-12-24", capacity: "2" });
    await registerForEvent(await as("s1", "2026-12-24"), { eventId: id });
    await expectCode(registerForEvent(await as("s2", "2026-12-25"), { eventId: id }), "conflict");
    await registerPerson(at(o, "2026-12-26"), { eventId: id, personId: p.s2 }); // a manager still can
    await expectCode(cancelRegistration(await as("s1", SOON), { eventId: id }), "conflict");
    await expectCode(registerPerson(at(o, SOON), { eventId: id, personId: p.s3 }), "conflict"); // full at the door
    const none = await published();
    await expectCode(registerForEvent(await as("s1"), { eventId: none }), "conflict");
  });

  it("someone who has left is passed over when a place comes free", async () => {
    const id = await published({ registration: "open", capacity: "1" });
    await registerPerson(o, { eventId: id, personId: p.s1 });
    await registerPerson(o, { eventId: id, personId: p.s4 });
    await registerPerson(o, { eventId: id, personId: p.s2 });
    await systemQuery("update student_profiles set status='withdrawn' where person_id=$1", [p.s4]);
    await cancelRegistration(await as("s1"), { eventId: id });
    expect(await names(id)).toEqual(["Ben Two"]);
    await systemQuery("update student_profiles set status='active' where person_id=$1", [p.s4]);
  });
});

describe("attendance and export", () => {
  it("is recorded from the first day on; the rest stays 'not recorded'", async () => {
    const id = await published({ registration: "open" });
    for (const k of ["s1", "s2", "t1"]) await registerPerson(o, { eventId: id, personId: p[k] });
    const rows = (await listParticipants(o, id)).rows;
    const reg = (n: string) => rows.find((r) => r.display_name === n)!.id;
    const mark = (ctx: WorkspaceCtx, marks: unknown) => markEventAttendance(ctx, { eventId: id, marks });
    await expectCode(mark(o, [{ registrationId: reg("Ana One"), attended: true }]), "conflict");
    const day = at(o, SOON);
    expect(await mark(day, [{ registrationId: reg("Ana One"), attended: true }, { registrationId: reg("Ben Two"), attended: false }])).toEqual({ changed: 2 });
    expect(await mark(day, [{ registrationId: reg("Ana One"), attended: true }])).toEqual({ changed: 0 });
    expect((await getEvent(day, id)).manage!.counts).toEqual({ registered: 3, waitlisted: 0, came: 1, absent: 1, unrecorded: 1 });
    expect((await listParticipants(day, id, { filter: "unrecorded" })).rows.map((r) => r.display_name)).toEqual(["=Tess Clerk"]);
    await expectCode(mark(await as("s1", SOON), [{ registrationId: reg("Ana One"), attended: true }]), "forbidden");
    await expectCode(mark(day, [{ registrationId: randomUUID(), attended: true }]), "not_found");
    await expectCode(edit(id, { startDate: "2027-01-05", endDate: "" }, day), "validation");

    const { csv, filename } = await participantsCsv(day, id);
    expect(filename).toBe(`event-participants-evt-${SOON}.csv`);
    expect(csv).toContain("'=Tess Clerk");
    expect(csv).toMatch(/S-1,Ana One,,learner,Grade 7A,registered,,came/);
    expect(csv).toMatch(/not_recorded/);
  });
});

describe("campus scope, isolation and the module switch", () => {
  it("a campus manager works inside their campuses only", async () => {
    await expectCode(createEvent(north, base()), "validation"); // must choose a campus
    await expectCode(createEvent(north, base({ campusId: campus1 })), "validation");
    await expectCode(createEvent(north, base({ campusId: campus2, audience: { campusIds: [campus1], sectionIds: [], roles: [] } })), "forbidden");
    await expectCode(createEvent(north, base({ campusId: campus2, audience: { campusIds: [], sectionIds: [sec7A], roles: [] } })), "forbidden");
    const id = await published({ campusId: campus2, registration: "open" }, north);
    expect((await getEvent(north, id)).manage!.audience.campusIds).toEqual([campus2]); // "everyone" = their campuses
    expect(await notices("n1", id)).toEqual(["published"]);
    expect(await notices("s1", id)).toEqual([]);
    await registerPerson(north, { eventId: id, personId: p.n1 });
    await expectCode(registerPerson(north, { eventId: id, personId: p.s1 }), "not_found");
    expect((await eventAudienceOptions(north)).sections.map((s) => s.name)).toEqual(["North 1"]);

    const main = await published({ campusId: campus1 });
    const whole = await published();
    const broad = await published({ campusId: campus2 }); // at their campus, but addressed to everyone
    for (const other of [main, whole, broad]) {
      await expectCode(cancelEvent(north, { eventId: other, reason: "x" }), "not_found");
      await expectCode(listParticipants(north, other), "not_found");
      await expectCode(updateEvent(north, { ...base({ campusId: campus2 }), eventId: other, version: 2 }), "not_found");
    }
    expect((await getEvent(north, whole)).manage).toBeNull(); // still in the audience
    expect((await listEvents(north, { view: "drafts" })).rows).toEqual([]);
  });

  it("another institution's ids are not found", async () => {
    const id = await published({ registration: "open" });
    for (const call of [
      getEvent(b, id),
      publishEvent(b, { eventId: id, version: 1 }),
      cancelEvent(b, { eventId: id, reason: "x" }),
      updateEvent(b, { ...base(), eventId: id, version: 2 }),
      registerForEvent(b, { eventId: id }),
      cancelRegistration(b, { eventId: id }),
      registerPerson(b, { eventId: id, personId: p.s1 }),
      listParticipants(b, id),
      participantsCsv(b, id),
      getEvent(o, "not-a-uuid"),
    ])
      await expectCode(call, "not_found");
    const own = await published({ registration: "open" }, b);
    await expectCode(registerPerson(b, { eventId: own, personId: p.s1 }), "not_found");
    expect((await listEvents(b)).rows.map((r) => r.id)).toEqual([own]);
  });

  it("switched off, it is off for the owner too", async () => {
    const off: WorkspaceCtx = { ...o, institution: { ...o.institution, modules: { ...o.institution.modules, events: false } } };
    const id = randomUUID();
    for (const call of [
      listEvents(off),
      getEvent(off, id),
      createEvent(off, base()),
      updateEvent(off, {}),
      publishEvent(off, {}),
      cancelEvent(off, {}),
      registerForEvent(off, {}),
      registerPerson(off, {}),
      cancelRegistration(off, {}),
      cancelRegistrationFor(off, {}),
      markEventAttendance(off, {}),
      listParticipants(off, id),
      participantsCsv(off, id),
      eventAudienceOptions(off),
      previewEventAudience(off, {}),
    ])
      await expectCode(call, "forbidden");
  });

  it("events are never deleted, and every notice has its wording", async () => {
    await expect(ctxTx(o, (tx) => tx.query("delete from events"))).rejects.toThrow(/permission denied/);
    for (const l of ["en", "km"] as const)
      for (const k of ["published", "changed", "cancelled", "place"])
        for (const part of ["title", "body"]) expect(messagesFor(l)[`events.notice.${k}.${part}`], `${l} ${k}.${part}`).toBeTruthy();
  });
});
