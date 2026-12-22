// Phase 4, transport: seats per direction, places over time, the driver's list, and who sees what.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import { listInbox } from "@/server/services/announcements";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { createEmployee, offboardEmployee } from "@/server/services/employees";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { addGuardianLink, createStudent, setStudentStatus } from "@/server/services/students";
import {
  assignRider,
  cancelRider,
  cancelTrip,
  completeTrip,
  drivingOrder,
  endRider,
  findRiders,
  getRider,
  getRoute,
  getTrip,
  listRiders,
  listRoutes,
  listTrips,
  listVehicles,
  markAllOff,
  markRider,
  moveRider,
  myTransport,
  openTrip,
  placeOptions,
  reopenTrip,
  saveRoute,
  saveVehicle,
  setRouteArchived,
  setVehicleArchived,
  transportAttention,
  type Mark,
} from "@/server/services/transport";
import { seedTransport } from "@/server/dev/seed-transport";
import en from "../messages/en/transport.json";
import km from "../messages/km/transport.json";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";
import type { UserRow } from "@/server/services/accounts";

const TODAY = "2026-12-21";
const TOMORROW = "2026-12-22";
const NEXT_WEEK = "2026-12-28";

let owner: UserRow;
let driver: UserRow;
let assistant: UserRow;
let otherDriver: UserRow;
let student: UserRow;
let parent: UserRow;
let north: UserRow;
let a: WorkspaceCtx;
let b: WorkspaceCtx;
let main: string;
let northCampus: string;
let driverP: string;
let assistantP: string;
let otherDriverP: string;
const L: string[] = [];
let northLearner: string;

const as = (u: UserRow, today = TODAY) => ctxFor(u, "alpha-tr", today);
const keyOf = (e: unknown) => (e as { messageKey: string }).messageKey;
const fieldsOf = (e: unknown) => (e as { fields?: Record<string, string> }).fields ?? {};
const dataOf = (e: unknown) => (e as { data?: Record<string, unknown> }).data ?? {};
const titles = async (u: UserRow, today = TODAY) => (await listInbox(await as(u, today), "en")).map((i) => i.title);

async function join(name: string, role: string, personId: string | null, campusId?: string) {
  const u = await makeUser(name);
  const { link } = await createInvitation(a, { email: u.email, role, personId, campusId });
  await acceptInvitation(u, link.split("/").pop()!);
  return u;
}

interface Made {
  vehicle: string;
  route: string;
  stops: string[];
}
const STOPS = [
  { name: "Market", pickup: "06:30", dropoff: "17:10" },
  { name: "Bridge", pickup: "06:40", dropoff: "17:00" },
  { name: "Pagoda", pickup: "06:50", dropoff: "16:50" },
];
let n = 0;
async function makeRoute(o: { seats?: number; stops?: typeof STOPS; driver?: string | null; assistant?: string | null; campus?: string; name?: string; vehicle?: string } = {}): Promise<Made> {
  n++;
  const vehicle = o.vehicle ?? (await saveVehicle(a, { name: `Bus ${n}`, plate: `2A-${n}`, seats: o.seats ?? 2 })).id;
  const route = (
    await saveRoute(a, { name: o.name ?? `Route ${n}`, campusId: o.campus ?? main, vehicleId: vehicle, driverPersonId: o.driver ?? "", assistantPersonId: o.assistant ?? "", stops: o.stops ?? STOPS })
  ).id;
  return { vehicle, route, stops: (await getRoute(a, route)).stops.map((s) => s.id) };
}
const place = (r: Made, personId: string, more: Record<string, unknown> = {}) => ({ personId, routeId: r.route, stopId: r.stops[0], directions: "both", startDate: TODAY, ...more });
const edit = async (r: Made, more: Record<string, unknown> = {}) => {
  const x = await getRoute(a, r.route);
  return { id: x.id, version: x.version, name: x.name, campusId: x.campus_id, vehicleId: x.vehicle_id, driverPersonId: x.driver_person_id, assistantPersonId: x.assistant_person_id, note: x.note, stops: x.stops.map((s) => ({ id: s.id, name: s.name, pickup: s.pickup_time, dropoff: s.dropoff_time })), ...more };
};
const mark = (ctx: WorkspaceCtx, tripId: string, personId: string, to: Mark, seen: Mark = "unmarked") => markRider(ctx, { tripId, personId, to, seen });

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Owner A");
  const ownerB = await makeUser("Owner B");
  await makeInstitution(owner, "alpha-tr");
  await makeInstitution(ownerB, "beta-tr");
  await systemQuery(`update institutions set modules = modules || '{"transport": true}'::jsonb`);
  a = await ctxFor(owner, "alpha-tr", TODAY);
  b = await ctxFor(ownerB, "beta-tr", TODAY);
  main = (await listCampuses(a))[0].id;
  northCampus = (await addCampus(a, "North")).id;
  const emp = async (num: string, name: string, campusId = main) =>
    (await createEmployee(a, { employeeNumber: num, displayName: name, jobTitle: "Driver", isEducator: false, campusIds: [campusId], email: "", startDate: "2026-01-01" })).personId;
  driverP = await emp("E-1", "Bun Driver");
  assistantP = await emp("E-2", "Srey Assistant");
  otherDriverP = await emp("E-3", "Kosal Driver");
  for (let i = 0; i < 6; i++) L.push((await createStudent(a, { studentNumber: `S-${i}`, displayName: `Learner ${i}`, campusId: main, birthDate: "2014-02-01", phone: "+85512000000" })).personId);
  northLearner = (await createStudent(a, { studentNumber: "S-N", displayName: "Learner North", campusId: northCampus })).personId;
  driver = await join("Bun Driver", "staff", driverP);
  assistant = await join("Srey Assistant", "staff", assistantP);
  otherDriver = await join("Kosal Driver", "staff", otherDriverP);
  student = await join("Learner 0", "student", L[0]);
  north = await join("North Officer", "services_officer", null, northCampus);
  const link = await addGuardianLink(a, { studentPersonId: L[0], name: "Parent", relationship: "mother" });
  parent = await join("Parent", "guardian", link.guardianPersonId);
});

beforeEach(async () => {
  for (const t of ["transport_trip_riders", "transport_trips", "transport_riders", "transport_stops", "transport_routes", "transport_vehicles", "inbox_items", "announcements"]) await systemQuery(`delete from ${t}`);
  a = await as(owner);
});

describe("vehicles and routes", () => {
  it("adds a vehicle and a route once, however often the answer is lost", async () => {
    const v = await saveVehicle(a, { name: "Bus", plate: "2A-1", seats: "12" });
    expect(await saveVehicle(a, { name: "Bus", plate: "2A-1", seats: 12 })).toEqual({ id: v.id, replayed: true });
    expect(fieldsOf(await expectCode(saveVehicle(a, { name: "bus", plate: "other", seats: 12 }), "validation")).name).toBe("transport.error.vehicleName");
    const input = { name: "R1", campusId: main, vehicleId: v.id, driverPersonId: driverP, assistantPersonId: "", note: "", stops: JSON.stringify(STOPS) };
    const r = await saveRoute(a, input);
    expect(await saveRoute(a, input)).toMatchObject({ id: r.id, replayed: true });
    expect(fieldsOf(await expectCode(saveRoute(a, { ...input, note: "different" }), "validation")).name).toBe("transport.error.routeName");
    expect((await listRoutes(a)).total).toBe(1);
  });

  it("checks stops, times and staff", async () => {
    const base = { name: "R", campusId: main, stops: STOPS };
    expect(fieldsOf(await expectCode(saveRoute(a, { ...base, stops: [] }), "validation")).stops).toBe("transport.error.stopsNeeded");
    expect(fieldsOf(await expectCode(saveRoute(a, { ...base, stops: "not json" }), "validation")).stops).toBe("transport.error.stopsNeeded");
    expect(fieldsOf(await expectCode(saveRoute(a, { ...base, stops: [{ name: "A", pickup: "07:00" }, { name: "B", pickup: "06:00" }] }), "validation"))["stops.1.pickup"]).toBe("transport.error.pickupOrder");
    expect(fieldsOf(await expectCode(saveRoute(a, { ...base, driverPersonId: driverP, assistantPersonId: driverP }), "validation")).assistantPersonId).toBe("transport.error.sameStaff");
    // A learner is not an employee.
    expect(fieldsOf(await expectCode(saveRoute(a, { ...base, driverPersonId: L[1] }), "validation")).driverPersonId).toBe("transport.error.staffUnknown");
  });

  it("warns about one driver or vehicle on two routes at the same time, and saves anyway", async () => {
    const r1 = await makeRoute({ driver: driverP, name: "Early" });
    const s = await saveRoute(a, { name: "Clash", campusId: main, vehicleId: r1.vehicle, driverPersonId: driverP, stops: [{ name: "X", pickup: "06:45", dropoff: "" }] });
    expect(s.clashes).toEqual([
      { kind: "vehicle", who: expect.stringContaining("Bus"), route: "Early", start: "06:30", end: "06:50" },
      { kind: "staff", who: "Bun Driver", route: "Early", start: "06:30", end: "06:50" },
    ]);
    expect((await getRoute(a, r1.route)).clashes).toHaveLength(2);
    const later = await saveRoute(a, { name: "Later", campusId: main, vehicleId: r1.vehicle, driverPersonId: driverP, stops: [{ name: "X", pickup: "08:00", dropoff: "18:30" }] });
    expect(later.clashes).toEqual([]);
  });

  it("detects two people editing one route", async () => {
    const r = await makeRoute();
    const first = await edit(r, { note: "one" });
    const second = await edit(r, { note: "two" });
    await saveRoute(a, first);
    expect((await saveRoute(a, first)).replayed).toBe(true);
    expect(keyOf(await expectCode(saveRoute(a, second), "conflict"))).toBe("transport.error.changed");
  });

  it("refuses fewer seats, a smaller vehicle or no vehicle than people have places", async () => {
    const r = await makeRoute({ seats: 3 });
    await assignRider(a, place(r, L[1]));
    await assignRider(a, place(r, L[2], { startDate: NEXT_WEEK }));
    const e = await expectCode(saveVehicle(a, { id: r.vehicle, name: "Bus", plate: "", seats: 1 }), "conflict");
    expect(keyOf(e)).toBe("transport.error.seatsBelowUse");
    expect(dataOf(e)).toMatchObject({ used: 2, seats: 1, date: NEXT_WEEK });
    await saveVehicle(a, { id: r.vehicle, name: "Bus", plate: "", seats: 2 });
    const small = (await saveVehicle(a, { name: "Van", plate: "", seats: 1 })).id;
    expect(dataOf(await expectCode(saveRoute(a, await edit(r, { vehicleId: small })), "conflict"))).toMatchObject({ used: 2, seats: 1 });
    expect(keyOf(await expectCode(saveRoute(a, await edit(r, { vehicleId: "" })), "conflict"))).toBe("transport.error.vehicleNeeded");
  });

  it("keeps what is in use: stops, routes and vehicles", async () => {
    const r = await makeRoute();
    const p = await assignRider(a, place(r, L[1], { stopId: r.stops[1] }));
    const all = await edit(r);
    const e = await expectCode(saveRoute(a, { ...all, stops: [all.stops[0], all.stops[2]] }), "conflict");
    expect(dataOf(e)).toEqual({ stop: "Bridge", n: 1 });
    expect(dataOf(await expectCode(setRouteArchived(a, r.route, true), "conflict"))).toEqual({ n: 1 });
    expect(dataOf(await expectCode(setVehicleArchived(a, r.vehicle, true), "conflict"))).toEqual({ n: 1 });
    await endRider(a, { riderId: p.id, lastDay: TODAY });
    a = await as(owner, TOMORROW);
    await saveRoute(a, { ...all, stops: [all.stops[0], all.stops[2]] });
    await setRouteArchived(a, r.route, true);
    await setVehicleArchived(a, r.vehicle, true);
    expect(keyOf(await expectCode(setRouteArchived(a, r.route, false), "conflict"))).toBe("transport.error.restoreVehicleFirst");
    await setVehicleArchived(a, r.vehicle, false);
    await setRouteArchived(a, r.route, false);
    expect((await listVehicles(a)).map((v) => v.routes.length)).toEqual([1]);
  });

  it("follows the drop-off times on the way home", () => {
    const s = (sort: number, dropoff_time: string | null) => ({ sort, dropoff_time });
    const seq = (list: ReturnType<typeof s>[]) => drivingOrder(list, "home").map((x) => x.sort);
    expect(seq([s(0, "17:10"), s(1, "17:00"), s(2, "16:50")])).toEqual([2, 1, 0]);
    expect(seq([s(0, "16:10"), s(1, "16:20"), s(2, null)])).toEqual([0, 1, 2]);
    expect(seq([s(0, "16:30"), s(1, "16:10"), s(2, "16:20")])).toEqual([1, 2, 0]);
    expect(drivingOrder([s(1, "1"), s(0, "2")], "to_school").map((x) => x.sort)).toEqual([0, 1]);
  });
});

describe("places", () => {
  it("counts seats per direction on every date from the start on", async () => {
    const r = await makeRoute({ seats: 1 });
    await assignRider(a, place(r, L[1], { directions: "to_school", endDate: "2026-12-25" }));
    // The way home is still free; the way to school is not.
    await assignRider(a, place(r, L[2], { directions: "home" }));
    const e = await expectCode(assignRider(a, place(r, L[3], { directions: "both", startDate: "2026-12-26" })), "conflict");
    expect(keyOf(e)).toBe("transport.error.full_home");
    // An open-ended place now would meet nobody on 26 December, but is full until the 25th.
    expect(dataOf(await expectCode(assignRider(a, place(r, L[3], { directions: "to_school" })), "conflict"))).toMatchObject({ used: 1, seats: 1, date: TODAY });
    await assignRider(a, place(r, L[3], { directions: "to_school", startDate: "2026-12-26" }));
    // A later place blocks an earlier one without an end, and leaves room for one that ends in time.
    const r2 = await makeRoute({ seats: 1 });
    await assignRider(a, place(r2, L[4], { startDate: NEXT_WEEK }));
    expect(dataOf(await expectCode(assignRider(a, place(r2, L[5])), "conflict"))).toMatchObject({ date: NEXT_WEEK });
    await assignRider(a, place(r2, L[5], { endDate: "2026-12-27" }));
    expect((await placeOptions(a)).find((x) => x.id === r2.route)!.free).toEqual({ to_school: 0, home: 0 });
  });

  it("repeats an assignment safely and refuses a second route at the same time", async () => {
    const r = await makeRoute();
    const r2 = await makeRoute();
    const first = await assignRider(a, place(r, L[1]));
    expect(await assignRider(a, place(r, L[1]))).toEqual({ id: first.id, replayed: true });
    expect(keyOf(await expectCode(assignRider(a, place(r2, L[1], { startDate: NEXT_WEEK })), "conflict"))).toBe("transport.error.overlap");
    await endRider(a, { riderId: first.id, lastDay: "2026-12-25" });
    const e = await expectCode(assignRider(a, place(r2, L[1], { startDate: "2026-12-25" })), "conflict");
    expect(keyOf(e)).toBe("transport.error.overlapUntil");
    expect(dataOf(e)).toEqual({ from: TODAY, to: "2026-12-25" });
    await assignRider(a, place(r2, L[1], { startDate: "2026-12-26" }));
    expect(await systemQuery("select id from transport_riders")).toHaveLength(2);
  });

  it("refuses past starts, wrong stops, routes without a vehicle and people who aren't current learners", async () => {
    const r = await makeRoute();
    const other = await makeRoute();
    expect(fieldsOf(await expectCode(assignRider(a, place(r, L[1], { startDate: "2026-12-20" })), "validation")).startDate).toBe("transport.error.startPast");
    expect(fieldsOf(await expectCode(assignRider(a, place(r, L[1], { stopId: other.stops[0] })), "validation")).stopId).toBe("transport.error.stopUnknown");
    expect(fieldsOf(await expectCode(assignRider(a, place(r, L[1], { endDate: "2026-12-01" })), "validation")).endDate).toBe("v.dateOrder");
    const bare = (await saveRoute(a, { name: "No bus", campusId: main, stops: STOPS })).id;
    const stop = (await getRoute(a, bare)).stops[0].id;
    expect(keyOf(await expectCode(assignRider(a, { personId: L[1], routeId: bare, stopId: stop, directions: "both", startDate: TODAY }), "conflict"))).toBe("transport.error.noVehicle");
    await expectCode(assignRider(a, place(r, driverP)), "not_found");
  });

  it("moves in one step: the old place ends the day before", async () => {
    const r = await makeRoute({ seats: 1 });
    const r2 = await makeRoute({ seats: 1 });
    const first = await assignRider(a, place(r, L[1]));
    const input = { riderId: first.id, routeId: r2.route, stopId: r2.stops[2], directions: "home", startDate: NEXT_WEEK, reason: "Moved house" };
    const moved = await moveRider(a, input);
    expect(await moveRider(a, input)).toEqual({ id: moved.id, replayed: true });
    const { rider, history } = await getRider(a, moved.id);
    expect(rider).toMatchObject({ route_id: r2.route, stop_name: "Pagoda", state: "upcoming", directions: "home" });
    expect(history).toMatchObject([{ id: first.id, end_date: "2026-12-27", end_reason: "Moved house", state: "current" }]);
    // The freed seat can be promised from the new date on.
    await assignRider(a, place(r, L[2], { startDate: NEXT_WEEK }));
  });

  it("a refused move changes nothing", async () => {
    const r = await makeRoute({ seats: 1 });
    const full = await makeRoute({ seats: 1 });
    await assignRider(a, place(full, L[2]));
    const p = await assignRider(a, place(r, L[1]));
    await expectCode(moveRider(a, { riderId: p.id, routeId: full.route, stopId: full.stops[0], directions: "both", startDate: NEXT_WEEK }), "conflict");
    expect((await getRider(a, p.id)).rider).toMatchObject({ end_date: null, state: "current" });
    expect(keyOf(await expectCode(moveRider(a, { riderId: p.id, routeId: r.route, stopId: r.stops[0], directions: "both", startDate: NEXT_WEEK }), "conflict"))).toBe("transport.error.samePlace");
    // Changing only the stop on a full route needs no extra seat.
    await moveRider(a, { riderId: p.id, routeId: r.route, stopId: r.stops[1], directions: "both", startDate: NEXT_WEEK });
  });

  it("a place that started today can be corrected or cancelled without keeping a seat", async () => {
    const r = await makeRoute({ seats: 1 });
    const p = await assignRider(a, place(r, L[1]));
    const moved = await moveRider(a, { riderId: p.id, routeId: r.route, stopId: r.stops[1], directions: "both", startDate: TODAY });
    expect((await getRoute(a, r.route)).peak.to_school.used).toBe(1);
    await cancelRider(a, { riderId: moved.id, reason: "Mistake" });
    expect(await cancelRider(a, { riderId: moved.id, reason: "Mistake" })).toEqual({ replayed: true });
    expect((await getRider(a, moved.id)).rider).toMatchObject({ state: "cancelled", end_reason: "Mistake" });
    await assignRider(a, place(r, L[2]));
    expect((await listRiders(a, { state: "ended" })).total).toBe(2);
    const later = await as(owner, TOMORROW);
    const [current] = (await listRiders(later, { state: "current" })).rows;
    expect(keyOf(await expectCode(cancelRider(later, { riderId: current.id }), "conflict"))).toBe("transport.error.alreadyStarted");
    expect(fieldsOf(await expectCode(endRider(a, { riderId: current.id, lastDay: "2026-12-20" }), "validation")).lastDay).toBe("transport.error.lastDayBeforeStart");
  });

  it("finds places by name, number, route and state", async () => {
    const r = await makeRoute();
    await assignRider(a, place(r, L[1]));
    await assignRider(a, place(r, L[2], { startDate: NEXT_WEEK }));
    expect((await listRiders(a, { q: "s-1" })).rows.map((x) => x.display_name)).toEqual(["Learner 1"]);
    expect((await listRiders(a, { state: "upcoming", routeId: r.route })).rows.map((x) => x.display_name)).toEqual(["Learner 2"]);
    expect((await listRiders(a)).total).toBe(2);
    expect((await findRiders(a, "Learner 1"))[0].person_id).toBe(L[1]);
  });
});

describe("needs attention", () => {
  it("lists learners who left and staff who left, and changes nothing", async () => {
    const r = await makeRoute({ driver: otherDriverP });
    const s = (await createStudent(a, { studentNumber: `S-W${n}`, displayName: "Leaver", campusId: main })).personId;
    const p = await assignRider(a, place(r, s));
    await setStudentStatus(a, s, { status: "withdrawn", effectiveDate: TODAY, reason: "x" });
    const gone = (await createEmployee(a, { employeeNumber: `E-W${n}`, displayName: "Gone Driver", jobTitle: "Driver", isEducator: false, campusIds: [main], email: "", startDate: "2026-01-01" })).personId;
    await saveRoute(a, await edit(r, { assistantPersonId: gone }));
    await offboardEmployee(a, gone, { effectiveDate: TODAY, reason: "" });
    a = await as(owner, TOMORROW);
    const t = await transportAttention(a);
    expect(t.riders.map((x) => [x.id, x.inactive])).toEqual([[p.id, true]]);
    expect(t.staff).toMatchObject([{ role: "assistant", name: "Gone Driver" }]);
    expect((await getRoute(a, r.route)).peak.to_school.used).toBe(1);
    expect(fieldsOf(await expectCode(saveRoute(a, await edit(r, { note: "x" })), "validation")).assistantPersonId).toBe("transport.error.staffLeft");
    expect(keyOf(await expectCode(moveRider(a, { riderId: p.id, routeId: r.route, stopId: r.stops[1], directions: "both", startDate: TOMORROW }), "conflict"))).toBe("transport.error.inactive");
    await endRider(a, { riderId: p.id, lastDay: TODAY });
    expect((await transportAttention(a)).riders).toEqual([]);
  });
});

describe("the driver's list", () => {
  let r: Made;
  beforeEach(async () => {
    r = await makeRoute({ seats: 5, driver: driverP, assistant: assistantP });
    await assignRider(a, place(r, L[0]));
    await assignRider(a, place(r, L[1], { stopId: r.stops[2] }));
    await assignRider(a, place(r, L[2], { stopId: r.stops[1], directions: "to_school" }));
  });
  const open = async (dir = "to_school", u = driver) => (await openTrip(await as(u), { routeId: r.route, direction: dir })).id;

  it("groups riders by stop in driving order, reversed on the way home, without contact details", async () => {
    const d = await as(driver);
    const before = await getTrip(d, r.route, "to_school");
    expect(before).toMatchObject({ status: "not_started", expected: 3, can_open: true, access: "staff" });
    await open();
    await open("home");
    const t = await getTrip(d, r.route, "to_school");
    expect(t.stops.map((s) => [s.name, s.time, s.riders.map((x) => x.display_name)])).toEqual([
      ["Market", "06:30", ["Learner 0"]],
      ["Bridge", "06:40", ["Learner 2"]],
      ["Pagoda", "06:50", ["Learner 1"]],
    ]);
    expect((await getTrip(d, r.route, "home")).stops.map((s) => s.name)).toEqual(["Pagoda", "Market"]);
    expect(Object.keys(t.stops[0].riders[0]).sort()).toEqual(["alighted_at", "class_name", "display_name", "local_name", "mark", "marked_at", "person_id"]);
    expect(JSON.stringify(t)).not.toMatch(/85512|S-0|phone|emergency/);
  });

  it("two people opening the list get the same one, and later changes to places don't touch it", async () => {
    const id = await open();
    expect(await open("to_school", assistant)).toBe(id);
    await assignRider(a, place(r, L[3]));
    const [first] = (await listRiders(a, { q: "Learner 2" })).rows;
    await cancelRider(a, { riderId: first.id });
    await openTrip(await as(driver), { routeId: r.route, direction: "to_school" });
    const names = (await getTrip(a, r.route, "to_school")).stops.flatMap((s) => s.riders.map((x) => x.display_name)).sort();
    expect(names).toEqual(["Learner 0", "Learner 1", "Learner 2"]);
    expect((await getTrip(a, r.route, "home")).expected).toBe(3);
  });

  it("driver and assistant mark different people without losing marks; the same person is reported", async () => {
    const id = await open();
    const d = await as(driver);
    const s = await as(assistant);
    await mark(d, id, L[0], "boarded");
    await mark(s, id, L[1], "not_boarded");
    const t = await getTrip(d, r.route, "to_school");
    expect(Object.fromEntries(t.stops.flatMap((x) => x.riders.map((y) => [y.person_id, y.mark])))).toEqual({ [L[0]]: "boarded", [L[1]]: "not_boarded", [L[2]]: "unmarked" });
    // Same person, same mark: fine. Another mark from an old screen: reported.
    await mark(s, id, L[0], "boarded");
    expect(keyOf(await expectCode(mark(s, id, L[0], "not_boarded"), "conflict"))).toBe("transport.trip.error.markedByOther");
    await mark(s, id, L[0], "not_boarded", "boarded");
    expect(keyOf(await expectCode(mark(d, id, L[2], "off"), "conflict"))).toBe("transport.trip.error.boardFirst");
  });

  it("refuses to finish with people unmarked or on board, and says how many", async () => {
    const id = await open();
    const d = await as(driver);
    const v = async () => (await getTrip(d, r.route, "to_school")).version;
    const e1 = await expectCode(completeTrip(d, { tripId: id, version: await v() }), "conflict");
    expect([keyOf(e1), dataOf(e1).unmarked]).toEqual(["transport.trip.error.unmarked", 3]);
    await mark(d, id, L[0], "boarded");
    await mark(d, id, L[1], "boarded");
    const e2 = await expectCode(completeTrip(d, { tripId: id, version: await v() }), "conflict");
    expect([keyOf(e2), dataOf(e2)]).toEqual(["transport.trip.error.unmarkedAndOnBoard", { unmarked: 1, onBoard: 2 }]);
    await mark(d, id, L[2], "not_boarded");
    const e3 = await expectCode(completeTrip(d, { tripId: id, version: await v() }), "conflict");
    expect([keyOf(e3), dataOf(e3).onBoard]).toEqual(["transport.trip.error.onBoard", 2]);
    const old = await v();
    await mark(d, id, L[0], "off", "boarded");
    expect(keyOf(await expectCode(markAllOff(d, { tripId: id, version: old }), "conflict"))).toBe("transport.trip.error.changed");
    expect(await markAllOff(d, { tripId: id, version: await v() })).toEqual({ n: 1 });
    expect(keyOf(await expectCode(completeTrip(d, { tripId: id, version: old }), "conflict"))).toBe("transport.trip.error.changed");
    const last = await v();
    expect(await completeTrip(d, { tripId: id, version: last })).toEqual({ replayed: false });
    expect(await completeTrip(d, { tripId: id, version: last })).toEqual({ replayed: true });
    expect(keyOf(await expectCode(mark(d, id, L[0], "boarded", "off"), "conflict"))).toBe("transport.trip.error.completed");
  });

  it("only a transport manager reopens a completed trip, with an audited reason", async () => {
    const id = await open();
    const d = await as(driver);
    for (const p of [L[0], L[1], L[2]]) await mark(d, id, p, "not_boarded");
    await completeTrip(d, { tripId: id, version: (await getTrip(d, r.route, "to_school")).version });
    const { version } = await getTrip(a, r.route, "to_school");
    await expectCode(reopenTrip(d, { tripId: id, version, reason: "typo" }), "forbidden");
    expect(fieldsOf(await expectCode(reopenTrip(a, { tripId: id, version, reason: " " }), "validation")).reason).toBe("v.required");
    await reopenTrip(a, { tripId: id, version, reason: "Wrong mark" });
    expect(await reopenTrip(a, { tripId: id, version, reason: "Wrong mark" })).toEqual({ replayed: true });
    expect((await getTrip(d, r.route, "to_school")).status).toBe("open");
    const [log] = await systemQuery<{ details: Record<string, unknown> }>("select details from audit_events where action='transport.trip_reopened' order by created_at desc limit 1");
    expect(log.details).toMatchObject({ from: "completed", reason: "Wrong mark" });
  });

  it("cancels with a reason, tells the riders, and can be taken back", async () => {
    const d = await as(driver);
    expect(fieldsOf(await expectCode(cancelTrip(d, { routeId: r.route, direction: "home", date: TODAY, reason: "" }), "validation")).reason).toBe("v.required");
    expect(fieldsOf(await expectCode(cancelTrip(d, { routeId: r.route, direction: "home", date: TOMORROW, reason: "x" }), "validation")).date).toBe("transport.trip.error.cancelToday");
    const id = await open();
    await mark(d, id, L[0], "boarded");
    const seen = (await getTrip(d, r.route, "to_school")).version;
    expect(dataOf(await expectCode(cancelTrip(d, { routeId: r.route, direction: "to_school", date: TODAY, version: seen, reason: "x" }), "conflict"))).toEqual({ onBoard: 1 });
    await cancelTrip(a, { routeId: r.route, direction: "home", date: TOMORROW, reason: "Flooded road" });
    expect(await cancelTrip(a, { routeId: r.route, direction: "home", date: TOMORROW, reason: "Flooded road" })).toEqual({ replayed: true });
    expect((await titles(parent)).filter((t) => t === en.transport.notice.cancelled_home.title)).toHaveLength(1);
    expect((await myTransport(await as(student)))[0].cancelled).toMatchObject([{ trip_date: TOMORROW, direction: "home", cancel_reason: "Flooded road" }]);
    expect(keyOf(await expectCode(openTrip(await as(driver, TOMORROW), { routeId: r.route, direction: "home" }), "conflict"))).toBe("transport.trip.error.cancelled");
    const t = await getTrip(a, r.route, "home", TOMORROW);
    await reopenTrip(a, { tripId: t.id, version: t.version, reason: "Road is open" });
    // The list is made on the day, from who rides on that day.
    await assignRider(a, place(r, L[3], { startDate: TOMORROW }));
    const day = await as(driver, TOMORROW);
    expect((await getTrip(day, r.route, "home")).status).toBe("not_started");
    await openTrip(day, { routeId: r.route, direction: "home" });
    expect((await getTrip(day, r.route, "home")).stops.flatMap((s) => s.riders)).toHaveLength(3);
  });

  it("drivers reach only their own routes and days; managers see every day", async () => {
    const id = await open();
    const o = await as(otherDriver);
    await expectCode(listTrips(o), "forbidden");
    const theirs = await makeRoute({ driver: otherDriverP });
    await assignRider(a, place(theirs, L[4]));
    const o2 = await as(otherDriver);
    expect((await listTrips(o2)).rows.map((x) => x.route_id)).toEqual([theirs.route, theirs.route]);
    await expectCode(getTrip(o2, r.route, "to_school"), "not_found");
    await expectCode(mark(o2, id, L[0], "boarded"), "not_found");
    await expectCode(openTrip(o2, { routeId: r.route, direction: "home" }), "not_found");
    await expectCode(cancelTrip(o2, { routeId: r.route, direction: "home", date: TODAY, reason: "x" }), "not_found");
    await expectCode(completeTrip(o2, { tripId: id, version: 1 }), "not_found");
    await expectCode(listRiders(o2), "forbidden");
    await expectCode(getTrip(await as(student), r.route, "to_school"), "forbidden");
    // The next day the driver still sees the unfinished list, and a manager any day.
    const next = await as(driver, TOMORROW);
    expect((await listTrips(next, { date: TODAY })).date).toBe(TOMORROW);
    expect((await listTrips(next)).unfinished).toMatchObject([{ route_id: r.route, trip_date: TODAY }]);
    expect((await getTrip(next, r.route, "to_school", TODAY)).status).toBe("open");
    await expectCode(getTrip(next, r.route, "home", TODAY), "not_found");
    expect((await listTrips(await as(owner, TOMORROW), { date: TODAY })).rows).toHaveLength(4);
  });
});

describe("learners and guardians", () => {
  it("see their own learner's place and mark, and nothing about anyone else", async () => {
    const r = await makeRoute({ seats: 5, driver: driverP });
    await assignRider(a, place(r, L[0]));
    await assignRider(a, place(r, L[1]));
    const p = await as(parent);
    let [m] = await myTransport(p);
    expect(m).toMatchObject({ person_id: L[0], self: false, current: { stop_name: "Market", pickup_time: "06:30", dropoff_time: "17:10", vehicle: expect.any(String), plate: expect.any(String) } });
    expect(m.today.map((t) => t.state)).toEqual(["not_started", "not_started"]);
    const d = await as(driver);
    const { id } = await openTrip(d, { routeId: r.route, direction: "to_school" });
    expect((await myTransport(p))[0].today[0].state).toBe("unmarked");
    await mark(d, id, L[0], "boarded");
    await mark(d, id, L[0], "off", "boarded");
    [m] = await myTransport(await as(student));
    expect(m).toMatchObject({ self: true, today: [{ state: "off", at: expect.any(Date) }, { state: "not_started" }] });
    expect(JSON.stringify(await myTransport(p))).not.toMatch(/Learner 1|Driver/);
    await expectCode(myTransport(d), "forbidden");
    await expectCode(getRoute(p, r.route), "forbidden");
  });

  it("guardians need a verified, current link that shows the schedule; adults must agree", async () => {
    const r = await makeRoute({ seats: 20 });
    const child = async (name: string, birthDate: string) => (await createStudent(a, { studentNumber: `${name}-${n}`, displayName: name, campusId: main, birthDate })).personId;
    const start = async (personId: string, link: Record<string, unknown>, sql?: string) => {
      const g = await addGuardianLink(a, { studentPersonId: personId, name: "G", relationship: "x", ...link });
      const u = await join("G", "guardian", g.guardianPersonId);
      if (sql) await systemQuery(`update guardian_links set ${sql} where id=$1`, [g.id]);
      await assignRider(a, place(r, personId));
      const c = await as(u);
      return [(await listInbox(c, "en")).length, await myTransport(c).then((x) => x.length, (e) => e.code)];
    };
    expect(await start(await child("Minor", "2014-01-01"), {})).toEqual([1, 1]);
    expect(await start(await child("Hidden", "2014-01-01"), { canViewSchedule: false })).toEqual([0, "forbidden"]);
    expect(await start(await child("Revoked", "2014-01-01"), {}, "revoked_at=now()")).toEqual([0, "forbidden"]);
    expect(await start(await child("Expired", "2014-01-01"), {}, "expires_at=now() - interval '1 day'")).toEqual([0, "forbidden"]);
    expect(await start(await child("Unverified", "2014-01-01"), {}, "verified_at=null")).toEqual([0, "forbidden"]);
    expect(await start(await child("Adult", "2000-01-01"), {})).toEqual([0, "forbidden"]);
    expect(await start(await child("AdultOk", "2000-01-01"), { studentAuthorized: true })).toEqual([1, 1]);
  });

  it("are told about a new place, a move, new times and an end; other stops are left alone", async () => {
    const r = await makeRoute({ seats: 5 });
    const p = await assignRider(a, place(r, L[0], { directions: "to_school" }));
    await assignRider(a, place(r, L[0], { directions: "to_school" }));
    const T = en.transport.notice;
    expect(await titles(parent)).toEqual([T.assigned.title]);
    const x = await edit(r);
    // Another stop, and only the way home: not this learner's times.
    await saveRoute(a, { ...x, stops: [{ ...x.stops[0], dropoff: "17:20" }, { ...x.stops[1], pickup: "06:45" }, x.stops[2]] });
    expect(await titles(parent)).toHaveLength(1);
    const y = await edit(r);
    await saveRoute(a, { ...y, stops: [{ ...y.stops[0], pickup: "06:25" }, y.stops[1], y.stops[2]] });
    expect(await titles(student)).toContain(T.stops.title);
    const m = await moveRider(a, { riderId: p.id, routeId: r.route, stopId: r.stops[1], directions: "both", startDate: NEXT_WEEK });
    await endRider(a, { riderId: m.id, lastDay: NEXT_WEEK });
    expect((await titles(parent)).sort()).toEqual([T.assigned.title, T.stops.title, T.moved.title, T.ended.title].sort());
    const texts = await systemQuery<{ body: string; link_path: string }>("select body, link_path from announcements");
    expect(texts.every((z) => !/Learner|Parent|\{/.test(z.body) && z.link_path === "/transport/mine")).toBe(true);
  });
});

describe("who may do what", () => {
  it("a manager of one campus finds nothing of another campus", async () => {
    const r = await makeRoute();
    const p = await assignRider(a, place(r, L[1]));
    const o = await as(north);
    expect((await listRoutes(o)).total).toBe(0);
    expect((await listRiders(o)).total).toBe(0);
    expect((await listTrips(o)).rows).toEqual([]);
    await expectCode(getRoute(o, r.route), "not_found");
    await expectCode(getRider(o, p.id), "not_found");
    await expectCode(endRider(o, { riderId: p.id, lastDay: TODAY }), "not_found");
    await expectCode(getTrip(o, r.route, "home"), "not_found");
    await expectCode(assignRider(o, place(r, northLearner)), "not_found");
    await expectCode(saveRoute(o, { name: "R", campusId: main, stops: STOPS }), "validation");
    expect(await findRiders(o, "Learner 1")).toEqual([]);
    // A vehicle shared with another campus can be used, not changed.
    const mine = await saveRoute(o, { name: "North", campusId: northCampus, vehicleId: r.vehicle, stops: STOPS });
    expect(mine.clashes[0]).toMatchObject({ kind: "vehicle", route: null });
    expect(keyOf(await expectCode(saveVehicle(o, { id: r.vehicle, name: "Z", plate: "", seats: 50 }), "conflict"))).toBe("transport.error.vehicleElsewhere");
    const stop = (await getRoute(o, mine.id)).stops[0].id;
    await assignRider(o, { personId: northLearner, routeId: mine.id, stopId: stop, directions: "both", startDate: TODAY });
    await expectCode(assignRider(o, { personId: L[2], routeId: mine.id, stopId: stop, directions: "both", startDate: TODAY }), "not_found");
  });

  it("another institution's ids are not found", async () => {
    const r = await makeRoute({ driver: driverP });
    const p = await assignRider(a, place(r, L[1]));
    const { id } = await openTrip(await as(driver), { routeId: r.route, direction: "to_school" });
    await expectCode(getRoute(b, r.route), "not_found");
    await expectCode(getRider(b, p.id), "not_found");
    await expectCode(getTrip(b, r.route, "to_school"), "not_found");
    await expectCode(mark(b, id, L[1], "boarded"), "not_found");
    await expectCode(endRider(b, { riderId: p.id, lastDay: TODAY }), "not_found");
    await expectCode(saveVehicle(b, { id: r.vehicle, name: "Z", seats: 5 }), "not_found");
    await expectCode(setRouteArchived(b, r.route, true), "not_found");
    await expectCode(assignRider(b, place(r, L[1])), "not_found");
    const cb = (await listCampuses(b))[0].id;
    expect(fieldsOf(await expectCode(saveRoute(b, { name: "R", campusId: cb, vehicleId: r.vehicle, stops: STOPS }), "validation")).vehicleId).toBe("transport.error.vehicleGone");
    expect(fieldsOf(await expectCode(saveRoute(b, { name: "R", campusId: cb, driverPersonId: driverP, stops: STOPS }), "validation")).driverPersonId).toBe("transport.error.staffUnknown");
  });

  it("the module switched off stops everyone, the owner included", async () => {
    const r = await makeRoute({ driver: driverP });
    await systemQuery(`update institutions set modules = modules || '{"transport": false}'::jsonb where slug='alpha-tr'`);
    try {
      const o = await as(owner);
      const calls = [() => listRoutes(o), () => listVehicles(o), () => saveVehicle(o, {}), () => saveRoute(o, {}), () => assignRider(o, {}), () => moveRider(o, {}), () => endRider(o, {}), () => cancelRider(o, {}), () => transportAttention(o), () => placeOptions(o)];
      for (const c of calls) expect(keyOf(await expectCode(c(), "forbidden"))).toBe("error.moduleDisabled");
      const d = await as(driver);
      for (const c of [() => listTrips(d), () => getTrip(d, r.route, "home"), () => openTrip(d, {}), () => markRider(d, {}), () => completeTrip(d, {}), () => cancelTrip(d, {}), () => reopenTrip(o, {}), () => markAllOff(d, {})])
        expect(keyOf(await expectCode(c(), "forbidden"))).toBe("error.moduleDisabled");
      expect(keyOf(await expectCode(myTransport(await as(student)), "forbidden"))).toBe("error.moduleDisabled");
    } finally {
      await systemQuery(`update institutions set modules = modules || '{"transport": true}'::jsonb where slug='alpha-tr'`);
    }
  });

  it("workspace code can't rewrite a place", async () => {
    const r = await makeRoute();
    await assignRider(a, place(r, L[1]));
    for (const sql of ["update transport_riders set start_date='2020-01-01'", "update transport_riders set directions='home'", "delete from transport_riders", "delete from transport_trip_riders"])
      await expect(ctxTx(a, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/);
  });
});

describe("demo data", () => {
  it("fills routes, places and one completed trip", async () => {
    const learners = [];
    for (let i = 0; i < 12; i++) learners.push((await createStudent(a, { studentNumber: `D-${i}`, displayName: `Demo ${i}`, campusId: main })).personId);
    await seedTransport({ services: a, campusId: main, driverPersonId: driverP, learnerPersonIds: learners });
    expect((await listTrips(a)).rows.map((x) => x.status)).toEqual(["not_started", "not_started", "not_started", "not_started"]);
    expect((await listTrips(a, { date: "2026-12-20" })).rows.filter((x) => x.status === "completed")).toHaveLength(1);
    const t = await transportAttention(a);
    expect([t.incomplete.length, t.openTrips.length, t.riders.length]).toEqual([1, 0, 0]);
  });
});

describe("texts", () => {
  const flat = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [`${p}${k}|${[...v.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join()}`] : flat(v, `${p}${k}.`)));
  it("Khmer has every key with the same placeholders", () => {
    expect(flat(km.transport).sort()).toEqual(flat(en.transport).sort());
  });
});
