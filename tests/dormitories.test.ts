// Phase 4, dormitories: beds on every date, moves in one step, and what a learner sees.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { createStudent, setStudentStatus } from "@/server/services/students";
import {
  cancelReservation,
  changeStayEnd,
  checkIn,
  checkOut,
  dormitoryAttention,
  findResidents,
  freeRooms,
  getDormitory,
  getRoom,
  getStay,
  listDormitories,
  listStays,
  moveStay,
  myRoom,
  reserveBed,
  saveDormitory,
  saveRoom,
  setDormitoryArchived,
  setRoomArchived,
} from "@/server/services/dormitories";
import { seedDormitories } from "@/server/dev/seed-dormitories";
import en from "../messages/en/dormitories.json";
import km from "../messages/km/dormitories.json";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";
import type { UserRow } from "@/server/services/accounts";

const TODAY = "2026-12-21";
let owner: UserRow;
let student: UserRow;
let north: UserRow;
let staff: UserRow;
let a: WorkspaceCtx;
let b: WorkspaceCtx;
let main: string;
let northCampus: string;
let dorm: string;
let n = 0;
const L: string[] = [];

const as = (u: UserRow, today = TODAY) => ctxFor(u, "alpha-do", today);
const keyOf = (e: unknown) => (e as { messageKey: string }).messageKey;
const fieldsOf = (e: unknown) => (e as { fields?: Record<string, string> }).fields ?? {};
const dataOf = (e: unknown) => (e as { data?: Record<string, unknown> }).data ?? {};

async function join(name: string, role: string, personId: string | null, campusId?: string) {
  const u = await makeUser(name);
  const { link } = await createInvitation(a, { email: u.email, role, personId, campusId });
  await acceptInvitation(u, link.split("/").pop()!);
  return u;
}
const room = async (beds: number, name = `R${++n}`) => (await saveRoom(a, { dormitoryId: dorm, name, floor: "1", beds })).id;
const bed = (personId: string, roomId: string, startDate = TODAY, endDate = "", more: Record<string, unknown> = {}) => ({ requestKey: randomUUID(), personId, roomId, startDate, endDate, ...more });
const live = (personId: string, roomId: string, startDate = TODAY, endDate = "") => reserveBed(a, bed(personId, roomId, startDate, endDate, { checkIn: "on" }));
const stay = async (id: string, ctx = a) => (await getStay(ctx, id)).stay;
const step = async (id: string, ctx = a) => ({ stayId: id, version: (await stay(id, ctx)).version });

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Owner A");
  const ownerB = await makeUser("Owner B");
  await makeInstitution(owner, "alpha-do", "university");
  await makeInstitution(ownerB, "beta-do", "university");
  await systemQuery(`update institutions set modules = modules || '{"dormitories": true}'::jsonb`);
  a = await as(owner);
  b = await ctxFor(ownerB, "beta-do", TODAY);
  main = (await listCampuses(a))[0].id;
  northCampus = (await addCampus(a, "North")).id;
  for (let i = 0; i < 6; i++) L.push((await createStudent(a, { studentNumber: `S-${i}`, displayName: `Learner ${i}`, campusId: main })).personId);
  student = await join("Learner 0", "student", L[0]);
  north = await join("North Officer", "services_officer", null, northCampus);
  staff = await join("Someone", "staff", null);
});
beforeEach(async () => {
  for (const t of ["dormitory_stays", "dormitory_rooms", "dormitories"]) await systemQuery(`delete from ${t}`);
  a = await as(owner);
  dorm = (await saveDormitory(a, { name: "Lotus House", campusId: main, rules: "Quiet after 22:00." })).id;
});

describe("dormitories and rooms", () => {
  it("adds them once, however often the answer is lost, and refuses a second one with the name", async () => {
    expect(await saveDormitory(a, { name: "Lotus House", campusId: main, rules: "Quiet after 22:00." })).toEqual({ id: dorm, replayed: true });
    expect(fieldsOf(await expectCode(saveDormitory(a, { name: "lotus house", campusId: main, rules: "" }), "validation")).name).toBe("dormitories.error.dormitoryName");
    const r = await room(2, "101");
    expect(await saveRoom(a, { dormitoryId: dorm, name: "101", floor: "1", beds: 2 })).toEqual({ id: r, replayed: true });
    expect(fieldsOf(await expectCode(saveRoom(a, { dormitoryId: dorm, name: "101", floor: "1", beds: 3 }), "validation")).name).toBe("dormitories.error.roomName");
    expect(fieldsOf(await expectCode(saveRoom(a, { dormitoryId: dorm, name: "x", beds: 0 }), "validation")).beds).toBe("dormitories.error.bedsRange");
    await saveDormitory(a, { id: dorm, name: "Lotus House", campusId: main, rules: "New rules" });
    expect((await listDormitories(a)).rows[0]).toMatchObject({ rules_note: "New rules", rooms: 1, beds: 2, free: 2 });
    expect(fieldsOf(await expectCode(saveDormitory(a, { id: dorm, name: "Lotus House", campusId: northCampus }), "validation")).campusId).toBe("dormitories.error.campusFixed");
  });

  it("lowering beds below use is refused with the numbers", async () => {
    const r = await room(3);
    await live(L[0], r);
    await reserveBed(a, bed(L[1], r, "2027-01-10"));
    const e = await expectCode(saveRoom(a, { id: r, dormitoryId: dorm, name: "X", beds: 1 }), "conflict");
    expect(keyOf(e)).toBe("dormitories.error.bedsBelowUse");
    expect(dataOf(e)).toEqual({ used: 2, beds: 1, date: "2027-01-10" });
    await saveRoom(a, { id: r, dormitoryId: dorm, name: "X", beds: 2 });
  });

  it("a room or dormitory with people or reservations can't be archived; an archived room takes no one", async () => {
    const r = await room(2);
    const s = await live(L[0], r);
    const res = await reserveBed(a, bed(L[1], r, "2027-02-01"));
    expect(dataOf(await expectCode(setRoomArchived(a, r, true), "conflict"))).toEqual({ living: 1, reserved: 1 });
    expect(dataOf(await expectCode(setDormitoryArchived(a, dorm, true), "conflict"))).toEqual({ living: 1, reserved: 1 });
    await checkOut(a, { ...(await step(s.id)), date: TODAY });
    await cancelReservation(a, await step(res.id));
    await setRoomArchived(a, r, true);
    expect(keyOf(await expectCode(reserveBed(a, bed(L[1], r)), "conflict"))).toBe("dormitories.error.roomArchived");
    expect(await freeRooms(a)).toEqual([]);
    await setRoomArchived(a, r, false);
    await setDormitoryArchived(a, dorm, true);
    expect(keyOf(await expectCode(reserveBed(a, bed(L[1], r)), "conflict"))).toBe("dormitories.error.roomArchived");
    expect((await listDormitories(a, { archived: true })).rows).toHaveLength(1);
    await setDormitoryArchived(a, dorm, false);
    await reserveBed(a, bed(L[1], r));
  });
});

describe("beds on every date", () => {
  it("refuses an overlapping stay and accepts one that fits between", async () => {
    const r = await room(1);
    await reserveBed(a, bed(L[0], r, "2027-01-01", "2027-01-31"));
    await reserveBed(a, bed(L[1], r, "2027-03-01"));
    const e = await expectCode(reserveBed(a, bed(L[2], r, "2027-01-31", "2027-02-10")), "conflict");
    expect(keyOf(e)).toBe("dormitories.error.full");
    expect(dataOf(e)).toMatchObject({ used: 1, beds: 1, date: "2027-01-31" });
    // Open-ended meets the March stay.
    expect(dataOf(await expectCode(reserveBed(a, bed(L[2], r, "2027-02-01")), "conflict"))).toMatchObject({ date: "2027-03-01" });
    await reserveBed(a, bed(L[2], r, "2027-02-01", "2027-02-28"));
    expect(await freeRooms(a, { start: "2027-01-05" })).toEqual([]);
    expect((await freeRooms(a, { start: TODAY, end: "2026-12-31" })).map((x) => x.free)).toEqual([1]);
  });

  it("shows beds in use, reserved and free for a chosen date", async () => {
    const r = await room(4);
    await live(L[0], r, "2026-12-01", "2027-01-05");
    await reserveBed(a, bed(L[1], r, "2027-01-01"));
    const on = async (date: string) => {
      const { rows } = await listDormitories(a, { date });
      const { rooms, totals } = await getDormitory(a, dorm, { date });
      expect(totals).toMatchObject({ in_use: rows[0].in_use, reserved: rows[0].reserved, free: rows[0].free });
      return [rooms[0].in_use, rooms[0].reserved, rooms[0].free];
    };
    expect(await on("2026-11-30")).toEqual([0, 0, 4]);
    expect(await on(TODAY)).toEqual([1, 0, 3]);
    expect(await on("2027-01-03")).toEqual([1, 1, 2]);
    expect(await on("2027-01-06")).toEqual([0, 1, 3]);
    const full = await room(1);
    await live(L[2], full);
    expect((await getDormitory(a, dorm, { onlyFree: true })).rooms.map((x) => x.id)).toEqual([r]);
  });

  it("someone past their last day keeps the bed until they leave or stay longer", async () => {
    const r = await room(1);
    const s = await live(L[0], r, "2026-12-01", "2026-12-25");
    const next = await reserveBed(a, bed(L[1], r, "2026-12-26"));
    a = await as(owner, "2026-12-26");
    const t = await dormitoryAttention(a);
    expect(t.overstays.map((x) => x.id)).toEqual([s.id]);
    expect(t.overfull).toMatchObject([{ beds: 1, used: 2 }]);
    expect((await stay(s.id)).overstay).toBe(true);
    expect(keyOf(await expectCode(checkIn(a, { ...(await step(next.id)), date: "2026-12-26" }), "conflict"))).toBe("dormitories.error.full");
    expect(await freeRooms(a, { start: "2027-06-01" })).toEqual([]);
    expect(keyOf(await expectCode(changeStayEnd(a, { ...(await step(s.id)), endDate: "2026-12-30" }), "conflict"))).toBe("dormitories.error.full");
    expect(fieldsOf(await expectCode(changeStayEnd(a, { ...(await step(s.id)), endDate: "2026-12-24" }), "validation")).endDate).toBe("dormitories.error.endPastCheckOut");
    await checkOut(a, { ...(await step(s.id)), date: "2026-12-26" });
    await checkIn(a, { ...(await step(next.id)), date: "2026-12-26" });
    expect((await dormitoryAttention(a)).overfull).toEqual([]);
  });

  it("changes the last day only when the bed is free on the added days", async () => {
    const r = await room(1);
    const s = await live(L[0], r, TODAY, "2026-12-31");
    await reserveBed(a, bed(L[1], r, "2027-01-10"));
    await changeStayEnd(a, { ...(await step(s.id)), endDate: "2027-01-09" });
    expect(dataOf(await expectCode(changeStayEnd(a, { ...(await step(s.id)), endDate: "" }), "conflict"))).toMatchObject({ date: "2027-01-10" });
    expect((await stay(s.id)).end_date).toBe("2027-01-09");
  });
});

describe("from reservation to check-out", () => {
  it("reserves once per request, checks in and out, and keeps the history", async () => {
    const r = await room(1);
    const input = bed(L[0], r, TODAY, "2027-01-31");
    const s = await reserveBed(a, input);
    expect(await reserveBed(a, input)).toEqual({ id: s.id, replayed: true });
    expect(keyOf(await expectCode(reserveBed(a, { ...input, endDate: "2027-02-01" }), "conflict"))).toBe("dormitories.error.requestKey");
    expect(keyOf(await expectCode(reserveBed(a, { ...input, personId: L[1] }), "conflict"))).toBe("dormitories.error.requestKey");
    const v = await step(s.id);
    await checkIn(a, { ...v, date: TODAY });
    expect(await checkIn(a, { ...v, date: TODAY })).toEqual({ replayed: true });
    expect(await reserveBed(a, input)).toEqual({ id: s.id, replayed: true });
    expect(keyOf(await expectCode(cancelReservation(a, v), "conflict"))).toBe("dormitories.error.notReserved");
    a = await as(owner, "2027-01-15");
    const w = await step(s.id);
    expect(fieldsOf(await expectCode(checkOut(a, { ...w, date: "2027-01-16" }), "validation")).date).toBe("dormitories.error.futureDate");
    expect(fieldsOf(await expectCode(checkOut(a, { ...w, date: "2026-12-20" }), "validation")).date).toBe("dormitories.error.outBeforeIn");
    await checkOut(a, { ...w, date: "2027-01-14", reason: "Left early" });
    expect(await checkOut(a, { ...w, date: "2027-01-14", reason: "Left early" })).toEqual({ replayed: true });
    expect(await stay(s.id)).toMatchObject({ status: "checked_out", checked_in_on: TODAY, checked_out_on: "2027-01-14", close_reason: "Left early" });
    // The bed is free from the check-out date on, but nobody lives in two rooms on one day.
    expect(dataOf(await expectCode(reserveBed(a, bed(L[0], r, "2027-01-13")), "conflict"))).toEqual({ date: "2027-01-14" });
    await reserveBed(a, bed(L[0], r, "2027-01-14"));
    expect((await listStays(a, { status: "checked_out" })).total).toBe(1);
  });

  it("two people working on one stay: the second sees that it changed", async () => {
    const r = await room(1);
    const s = await reserveBed(a, bed(L[0], r));
    const old = await step(s.id);
    await changeStayEnd(a, { ...old, endDate: "2027-01-31" });
    expect(keyOf(await expectCode(cancelReservation(a, old), "conflict"))).toBe("dormitories.error.changed");
    expect(keyOf(await expectCode(checkIn(a, { ...old, date: TODAY }), "conflict"))).toBe("dormitories.error.changed");
  });

  it("an early arrival needs the bed on the extra days too", async () => {
    const r = await room(1);
    await live(L[0], r, "2026-12-01", "2026-12-22");
    const s = await reserveBed(a, bed(L[1], r, "2026-12-23"));
    expect(dataOf(await expectCode(checkIn(a, { ...(await step(s.id)), date: TODAY }), "conflict"))).toMatchObject({ date: TODAY });
    expect(fieldsOf(await expectCode(checkIn(a, { ...(await step(s.id)), date: "2026-12-23" }), "validation")).date).toBe("dormitories.error.futureDate");
  });

  it("one bed per learner, current learners only, sensible dates", async () => {
    const r = await room(5);
    await reserveBed(a, bed(L[0], r));
    expect(keyOf(await expectCode(reserveBed(a, bed(L[0], r)), "conflict"))).toBe("dormitories.error.hasReservation");
    await live(L[1], r);
    expect(keyOf(await expectCode(reserveBed(a, bed(L[1], r)), "conflict"))).toBe("dormitories.error.hasRoom");
    await expectCode(reserveBed(a, bed(randomUUID(), r)), "not_found");
    expect(fieldsOf(await expectCode(reserveBed(a, bed(L[2], r, TODAY, "2026-12-01")), "validation")).endDate).toBe("v.dateOrder");
    expect(fieldsOf(await expectCode(reserveBed(a, bed(L[2], r, "2020-01-01")), "validation")).startDate).toBe("dormitories.error.startTooEarly");
    expect(fieldsOf(await expectCode(live(L[2], r, "2026-12-22"), "validation")).startDate).toBe("dormitories.error.checkInFuture");
    expect(fieldsOf(await expectCode(reserveBed(a, bed(L[2], "")), "validation")).roomId).toBe("dormitories.error.chooseRoom");
  });
});

describe("moving", () => {
  it("leaves one room and enters the other on the same day, linked, in one step", async () => {
    const r1 = await room(1, "Old");
    const r2 = await room(1, "New");
    const s = await live(L[0], r1, "2026-12-01", "2027-01-31");
    const input = { ...(await step(s.id)), requestKey: randomUUID(), roomId: r2, date: TODAY, endDate: "2027-01-31", reason: "Repairs" };
    const m = await moveStay(a, input);
    expect(await moveStay(a, input)).toEqual({ id: m.id, replayed: true });
    expect(keyOf(await expectCode(moveStay(a, { ...input, endDate: "" }), "conflict"))).toBe("dormitories.error.requestKey");
    expect(await stay(m.id)).toMatchObject({ status: "checked_in", room_name: "New", checked_in_on: TODAY, end_date: "2027-01-31", moved_from_stay_id: s.id });
    expect(await stay(s.id)).toMatchObject({ status: "checked_out", checked_out_on: TODAY, close_reason: "Repairs" });
    // One person, one bed on the day of the move; the old bed is free at once.
    expect((await listDormitories(a)).rows[0]).toMatchObject({ in_use: 1, free: 1 });
    await live(L[1], r1);
  });

  it("a refused move changes nothing", async () => {
    const r1 = await room(1);
    const r2 = await room(1);
    const s = await live(L[0], r1);
    await reserveBed(a, bed(L[1], r2, "2027-01-10"));
    const go = async (more: Record<string, unknown> = {}) => moveStay(a, { ...(await step(s.id)), requestKey: randomUUID(), roomId: r2, date: TODAY, endDate: "", ...more });
    expect(dataOf(await expectCode(go(), "conflict"))).toMatchObject({ date: "2027-01-10" });
    expect(await stay(s.id)).toMatchObject({ status: "checked_in", version: 1 });
    expect(fieldsOf(await expectCode(go({ roomId: r1 }), "validation")).roomId).toBe("dormitories.error.sameRoom");
    expect(fieldsOf(await expectCode(go({ date: "2026-12-22" }), "validation")).date).toBe("dormitories.error.futureDate");
    await go({ endDate: "2027-01-09" });
  });

  it("a reservation moves by being cancelled and made again", async () => {
    const r1 = await room(1);
    const r2 = await room(1);
    const s = await reserveBed(a, bed(L[0], r1, "2027-01-01"));
    const m = await moveStay(a, { ...(await step(s.id)), requestKey: randomUUID(), roomId: r2, date: "2027-01-01", endDate: "" });
    expect((await stay(s.id)).status).toBe("cancelled");
    expect(await stay(m.id)).toMatchObject({ status: "reserved", moved_from_stay_id: s.id, checked_in_on: null });
    expect((await freeRooms(a)).map((x) => x.id)).toEqual([r1]);
  });
});

describe("needs attention", () => {
  it("learners who left keep their bed until someone decides", async () => {
    const r = await room(2);
    const p = (await createStudent(a, { studentNumber: `S-W${n}`, displayName: "Leaver", campusId: main })).personId;
    const s = await live(p, r);
    await setStudentStatus(a, p, { status: "graduated", effectiveDate: TODAY, reason: "x" });
    expect((await dormitoryAttention(a)).inactive.map((x) => x.id)).toEqual([s.id]);
    expect((await listDormitories(a)).rows[0].in_use).toBe(1);
    const other = await room(1);
    expect(keyOf(await expectCode(moveStay(a, { ...(await step(s.id)), requestKey: randomUUID(), roomId: other, date: TODAY }), "conflict"))).toBe("dormitories.error.inactive");
    await checkOut(a, { ...(await step(s.id)), date: TODAY });
    expect((await dormitoryAttention(a)).inactive).toEqual([]);
  });

  it("lists late arrivals and reservations that passed", async () => {
    const r = await room(2);
    const late = await reserveBed(a, bed(L[0], r, TODAY, "2027-01-31"));
    const passed = await reserveBed(a, bed(L[1], r, TODAY, "2026-12-22"));
    a = await as(owner, "2026-12-24");
    const t = await dormitoryAttention(a);
    expect([t.late.map((x) => x.id), t.lapsed.map((x) => x.id)]).toEqual([[late.id], [passed.id]]);
    expect(keyOf(await expectCode(checkIn(a, { ...(await step(passed.id)), date: "2026-12-24" }), "conflict"))).toBe("dormitories.error.endBeforeCheckIn");
    expect((await listDormitories(a)).rows[0]).toMatchObject({ reserved: 1, free: 1 });
  });
});

describe("who sees what", () => {
  it("a learner sees their own room, rules and history, and no other resident", async () => {
    const r = await room(3, "201");
    await live(L[1], r);
    const s = await live(L[0], r, "2026-12-01");
    await checkOut(a, { ...(await step(s.id)), date: "2026-12-10", reason: "private note" });
    const c = await as(student);
    expect(await myRoom(c)).toMatchObject({ current: null, history: [{ room_name: "201", checked_out_on: "2026-12-10" }] });
    await live(L[0], r, "2026-12-15");
    const mine = await myRoom(c);
    expect(mine.current).toMatchObject({ room_name: "201", dormitory_name: "Lotus House", rules_note: "Quiet after 22:00.", status: "checked_in" });
    expect(JSON.stringify(mine)).not.toMatch(/Learner|private note|S-1/);
    await expectCode(getRoom(c, r), "forbidden");
    await expectCode(getStay(c, s.id), "forbidden");
    await expectCode(myRoom(a), "forbidden");
    await expectCode(listStays(await as(staff)), "forbidden");
  });

  it("a manager of one campus finds nothing of another campus", async () => {
    const r = await room(2);
    const s = await live(L[0], r);
    const o = await as(north);
    expect((await listDormitories(o)).rows).toEqual([]);
    expect((await listStays(o)).total).toBe(0);
    expect(await freeRooms(o)).toEqual([]);
    expect(await findResidents(o, "Learner")).toEqual([]);
    for (const p of [getDormitory(o, dorm), getRoom(o, r), getStay(o, s.id), saveRoom(o, { dormitoryId: dorm, name: "x", beds: 1 }), setRoomArchived(o, r, true), checkOut(o, { stayId: s.id, version: 1, date: TODAY }), reserveBed(o, bed(L[1], r))])
      await expectCode(p, "not_found");
    await expectCode(saveDormitory(o, { name: "D", campusId: main }), "validation");
    await saveDormitory(o, { name: "D", campusId: northCampus });
  });

  it("another institution's ids are not found", async () => {
    const r = await room(2);
    const s = await live(L[0], r);
    for (const p of [
      getDormitory(b, dorm),
      getRoom(b, r),
      getStay(b, s.id),
      saveDormitory(b, { id: dorm, name: "Z", campusId: (await listCampuses(b))[0].id }),
      setDormitoryArchived(b, dorm, true),
      checkOut(b, { stayId: s.id, version: 1, date: TODAY }),
      moveStay(b, { stayId: s.id, version: 1, requestKey: randomUUID(), roomId: r, date: TODAY }),
      reserveBed(b, bed(L[1], r)),
    ])
      await expectCode(p, "not_found");
    expect((await listStays(b)).total).toBe(0);
  });

  it("the module switched off stops everyone, the owner included", async () => {
    await systemQuery(`update institutions set modules = modules || '{"dormitories": false}'::jsonb where slug='alpha-do'`);
    try {
      const o = await as(owner);
      const c = await as(student);
      const calls = [() => listDormitories(o), () => getDormitory(o, dorm), () => getRoom(o, dorm), () => listStays(o), () => getStay(o, dorm), () => freeRooms(o), () => findResidents(o, "Le"), () => dormitoryAttention(o), () => saveDormitory(o, {}), () => saveRoom(o, {}), () => setDormitoryArchived(o, dorm, true), () => setRoomArchived(o, dorm, true), () => reserveBed(o, {}), () => checkIn(o, {}), () => changeStayEnd(o, {}), () => checkOut(o, {}), () => cancelReservation(o, {}), () => moveStay(o, {}), () => myRoom(c)];
      for (const f of calls) expect(keyOf(await expectCode(f(), "forbidden"))).toBe("error.moduleDisabled");
    } finally {
      await systemQuery(`update institutions set modules = modules || '{"dormitories": true}'::jsonb where slug='alpha-do'`);
    }
  });

  it("workspace code can't rewrite a stay", async () => {
    await live(L[0], await room(1));
    for (const sql of ["update dormitory_stays set room_id=gen_random_uuid()", "update dormitory_stays set start_date='2020-01-01'", "delete from dormitory_stays"]) await expect(ctxTx(a, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/);
  });
});

describe("demo data", () => {
  it("fills rooms, residents, one overstay and two reservations", async () => {
    const learners = [];
    for (let i = 0; i < 16; i++) learners.push((await createStudent(a, { studentNumber: `D-${i}`, displayName: `Demo ${i}`, campusId: main })).personId);
    await seedDormitories({ services: a, campusId: main, learnerPersonIds: learners });
    const demo = (await listDormitories(a)).rows.find((x) => x.name.includes("demo"))!;
    expect(demo).toMatchObject({ rooms: 4, beds: 12, in_use: 5, reserved: 0, free: 7 });
    const t = await dormitoryAttention(a);
    expect([t.overstays.length, t.overfull.length, t.late.length, t.lapsed.length]).toEqual([1, 0, 0, 0]);
    expect((await listStays(a, { status: "reserved" })).total).toBe(2);
  });
});

describe("texts", () => {
  const flat = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [`${p}${k}|${[...v.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join()}`] : flat(v, `${p}${k}.`)));
  it("Khmer has every key with the same placeholders", () => {
    expect(flat(km.dormitories).sort()).toEqual(flat(en.dormitories).sort());
  });
});
