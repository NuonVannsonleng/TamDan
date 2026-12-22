// Inventory (phase 4): stock that never goes below zero, balanced transfers, corrections with a
// reason, retries, tagged equipment with its refusals, campus scope, isolation and the module switch.
import { globSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import { addDays } from "@/lib/dates";
import { seedInventory } from "@/server/dev/seed-inventory";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { createEmployee, offboardEmployee } from "@/server/services/employees";
import * as inv from "@/server/services/inventory";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { createStudent } from "@/server/services/students";
import en from "../messages/en/inventory.json";
import km from "../messages/km/inventory.json";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const TODAY = "2026-12-21";
let o: WorkspaceCtx;
let b: WorkspaceCtx;
let main: string;
let north: string;
let store: string;
let lab: string;
let far: string; // location on the north campus
let seq = 0;

const on = (ctx: WorkspaceCtx, days: number): WorkspaceCtx => ({ ...ctx, today: addDays(ctx.today, days) });
const key = async (p: Promise<unknown>, code: string) => ((await expectCode(p, code)) as { messageKey: string }).messageKey;
const field = async (p: Promise<unknown>) => ((await expectCode(p, "validation")) as { fields: Record<string, string> }).fields;
const place = async (name: string, campusId: string, ctx = o) => (await inv.createLocation(ctx, { name, campusId, requestKey: randomUUID() })).id;
const item = async (kind: "stock" | "asset", ctx = o, d: Record<string, unknown> = {}) => (await inv.createItem(ctx, { name: `Item ${++seq}`, kind, requestKey: randomUUID(), ...d })).id;
const move = (itemId: string, action: string, locationId: string, quantity: number | string, d: Record<string, unknown> = {}, ctx = o) =>
  inv.moveStock(ctx, { itemId, action, locationId, quantity, requestKey: randomUUID(), ...d });
const piece = async (itemId: string, locationId = store, ctx = o) => (await inv.createAsset(ctx, { itemId, tag: `T-${++seq}`, condition: "good", locationId, requestKey: randomUUID() })).id;
const stockAt = async (itemId: string, ctx = o) => Object.fromEntries((await inv.getItem(ctx, itemId)).stock.map((s) => [s.location_id, s.on_hand]));
const employee = async (campusId = main) =>
  (await createEmployee(o, { employeeNumber: `E-${++seq}`, displayName: `Employee ${seq}`, jobTitle: "Clerk", isEducator: false, campusIds: [campusId], email: "", startDate: "2026-01-01" })).personId;
async function member(role: string, personId: string | null, campusId?: string) {
  const u = await makeUser(`Member ${++seq}`);
  const i = await createInvitation(o, { email: u.email, role, personId, campusId });
  await acceptInvitation(u, tokenOf(i.link));
  return ctxFor(u, "alpha-inv", TODAY);
}

beforeAll(async () => {
  await freshDb();
  const ownerA = await makeUser("Owner A");
  const ownerB = await makeUser("Owner B");
  await makeInstitution(ownerA, "alpha-inv");
  await makeInstitution(ownerB, "beta-inv");
  await systemQuery(`update institutions set modules = modules || '{"inventory": true}'::jsonb`);
  o = await ctxFor(ownerA, "alpha-inv", TODAY);
  b = await ctxFor(ownerB, "beta-inv", TODAY);
  main = (await listCampuses(o))[0].id;
  north = (await addCampus(o, "North")).id;
  store = await place("Store", main);
  lab = await place("Lab", main);
  far = await place("Store", north);
});

describe("stock", () => {
  it("on hand is the sum of movements, per location", async () => {
    const i = await item("stock");
    const p = await employee();
    expect(await move(i, "receive", store, 10)).toEqual({ onHand: 10, recorded: true, replayed: false });
    await move(i, "issue", store, 4, { personId: p });
    await move(i, "return", store, 1, { personId: p });
    await move(i, "transfer", store, 5, { toLocationId: lab });
    expect(await stockAt(i)).toEqual({ [store]: 2, [lab]: 5 });
    const v = await inv.getItem(o, i);
    expect(v.item.on_hand).toBe(7);
    expect(v.holders).toMatchObject([{ person_id: p, outstanding: 3 }]);
    expect(v.movements.rows).toHaveLength(5);
    expect(v.movements.rows.every((m) => m.recorded_by === "Owner A" && m.moved_on === TODAY)).toBe(true);
    const both = await systemQuery<{ q: number; t: string }>("select quantity as q, transfer_id as t from inventory_movements where item_id=$1 and transfer_id is not null", [i]);
    expect(both.map((m) => m.q).sort()).toEqual([-5, 5]);
    expect(both[0].t).toBe(both[1].t);
  });

  it("never goes below zero, even when two people take the last ones", async () => {
    const i = await item("stock");
    await move(i, "receive", store, 5);
    expect(await key(move(i, "issue", store, 6), "conflict")).toBe("inventory.error.notEnough");
    expect(await key(move(i, "issue", lab, 1), "conflict")).toBe("inventory.error.notEnough");
    expect(await key(move(i, "transfer", store, 6, { toLocationId: lab }), "conflict")).toBe("inventory.error.notEnough");
    const res = await Promise.allSettled([move(i, "issue", store, 3), move(i, "issue", store, 3)]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await stockAt(i)).toEqual({ [store]: 2 });
  });

  it("the same request records once; the same key for other input is a conflict", async () => {
    const i = await item("stock");
    for (const [action, d] of [
      ["receive", {}],
      ["issue", { reason: "Class" }],
      ["transfer", { toLocationId: lab }],
      ["count", { reason: "Counted" }],
    ] as const) {
      const requestKey = randomUUID();
      const n = action === "receive" ? 20 : action === "count" ? 9 : 5;
      const first = await move(i, action, store, n, { ...d, requestKey });
      expect(await move(i, action, store, n, { ...d, requestKey }), action).toEqual({ ...first, replayed: true });
      expect(await key(move(i, action, store, n + 1, { ...d, requestKey }), "conflict"), action).toBe("inventory.error.requestReused");
    }
    expect(await stockAt(i)).toEqual({ [store]: 9, [lab]: 5 });
    expect((await inv.getItem(o, i)).movements.total).toBe(5);
  });

  it("a count needs a reason and records only the difference", async () => {
    const i = await item("stock");
    await move(i, "receive", store, 8);
    expect(await field(move(i, "count", store, 7))).toEqual({ reason: "inventory.error.countReason" });
    expect(await move(i, "count", store, 6, { reason: "Two broken" })).toMatchObject({ onHand: 6 });
    expect((await inv.getItem(o, i)).movements.rows[0]).toMatchObject({ kind: "count_correction", quantity: -2, reason: "Two broken" });
    expect(await move(i, "count", store, 6, { reason: "Again" })).toEqual({ onHand: 6, recorded: false, replayed: false });
    expect(await move(i, "count", store, 0, { reason: "All gone" })).toMatchObject({ onHand: 0 });
  });

  it("checks the form", async () => {
    const i = await item("stock");
    expect(await field(move(i, "receive", store, 0))).toEqual({ quantity: "inventory.error.atLeastOne" });
    expect(await field(move(i, "receive", store, ""))).toHaveProperty("quantity");
    expect(await field(move(i, "receive", store, "1.5"))).toHaveProperty("quantity");
    expect(await field(move(i, "transfer", store, 1))).toEqual({ toLocationId: "v.required" });
    expect(await field(move(i, "transfer", store, 1, { toLocationId: store }))).toEqual({ toLocationId: "inventory.error.sameLocation" });
    expect(await field(move(i, "receive", store, 1, { movedOn: addDays(TODAY, 1) }))).toEqual({ movedOn: "inventory.error.future" });
    await expectCode(move(i, "receive", store, 1, { movedOn: "soon" }), "validation");
    await expectCode(move(await item("asset"), "receive", store, 1), "not_found");
  });

  it("people return only what they were given, also after they leave", async () => {
    const i = await item("stock");
    const p = await employee();
    await move(i, "receive", store, 5);
    expect(await key(move(i, "return", store, 1, { personId: p }), "not_found")).toBe("inventory.error.notIssued");
    await move(i, "issue", store, 2, { personId: p });
    expect(await field(move(i, "return", store, 3, { personId: p }))).toEqual({ quantity: "inventory.error.moreThanIssued" });
    await offboardEmployee(o, p, { effectiveDate: TODAY, reason: "" });
    await expectCode(move(i, "issue", store, 1, { personId: p }, on(o, 1)), "not_found");
    expect(await move(i, "return", store, 2, { personId: p }, on(o, 1))).toMatchObject({ onHand: 5 });
  });

  it("lists low stock first and by filter", async () => {
    const low = await item("stock", o, { name: "Low thing", reorderLevel: "3", code: "LOW-1" });
    await move(low, "receive", store, 3);
    const list = await inv.listItems(o, { low: true });
    expect(list.rows.map((r) => r.id)).toEqual([low]);
    expect((await inv.inventorySummary(o)).low).toBe(1);
    await move(low, "receive", store, 1);
    expect((await inv.listItems(o, { low: true })).total).toBe(0);
    expect((await inv.listItems(o, { q: "low-1" })).rows.map((r) => r.id)).toEqual([low]);
    expect(await field(inv.createItem(o, { name: "Other", kind: "stock", code: "low-1", requestKey: randomUUID() }))).toEqual({ code: "inventory.error.codeUsed" });
  });

  it("exports stock on hand with formulas neutralised", async () => {
    const i = await item("stock", o, { name: "=HYPERLINK(1)" });
    await move(i, "receive", lab, 2);
    const { csv, filename } = await inv.stockCsv(o);
    expect(filename).toBe(`stock-on-hand-alpha-inv-${TODAY}.csv`);
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toMatch(/,Lab,2,piece,/);
  });

  it("archives items and locations only when they are empty", async () => {
    const i = await item("stock");
    const corner = await place("Corner", main);
    await move(i, "receive", corner, 1);
    expect(await key(inv.setItemArchived(o, i, true), "conflict")).toBe("inventory.error.archiveStock");
    expect(await key(inv.setLocationArchived(o, corner, true), "conflict")).toBe("inventory.error.locationInUse");
    await move(i, "issue", corner, 1);
    await inv.setLocationArchived(o, corner, true);
    expect(await field(move(i, "receive", corner, 1))).toEqual({ locationId: "inventory.error.locationArchived" });
    await inv.setItemArchived(o, i, true);
    expect(await key(move(i, "receive", store, 1), "conflict")).toBe("inventory.error.itemArchived");
    const a = await item("asset");
    await piece(a);
    expect(await key(inv.setItemArchived(o, a, true), "conflict")).toBe("inventory.error.archiveEquipment");
    expect(await field(inv.createLocation(o, { name: "store", campusId: main, requestKey: randomUUID() }))).toEqual({ name: "inventory.error.locationName" });
  });
});

describe("equipment", () => {
  const give = (assetId: string, personId: string, d: Record<string, unknown> = {}, ctx = o) => inv.assignAsset(ctx, { assetId, personId, requestKey: randomUUID(), ...d });

  it("is assigned to one person at a time and taken back with its condition", async () => {
    const a = await piece(await item("asset"));
    const p = await employee();
    const requestKey = randomUUID();
    const first = await give(a, p, { requestKey, dueOn: addDays(TODAY, 2) });
    expect(await give(a, p, { requestKey, dueOn: addDays(TODAY, 2) })).toEqual({ id: first.id, replayed: true });
    expect(await key(give(a, await employee(), { requestKey }), "conflict")).toBe("inventory.error.requestReused");
    expect(await key(give(a, await employee()), "conflict")).toBe("inventory.error.alreadyAssigned");
    const late = on(o, 5);
    expect((await inv.listAssets(late, { state: "overdue" })).rows).toMatchObject([{ id: a, days_late: 3 }]);
    expect((await inv.inventorySummary(late)).overdue).toBe(1);
    const back = { assignmentId: first.id, condition: "damaged", note: "Cracked", toRepair: "1" };
    expect(await inv.takeBackAsset(o, back)).toEqual({ replayed: false });
    expect(await inv.takeBackAsset(o, back)).toEqual({ replayed: true });
    expect(await key(inv.takeBackAsset(o, { ...back, condition: "good" }), "conflict")).toBe("inventory.error.alreadyReturned");
    const v = await inv.getAsset(o, a);
    expect(v.asset).toMatchObject({ condition: "damaged", status: "repair", assignment: null });
    expect(v.history).toMatchObject([{ return_condition: "damaged", return_note: "Cracked", returned_on: TODAY }]);
  });

  it("two people can't assign the same piece at once", async () => {
    const a = await piece(await item("asset"));
    const res = await Promise.allSettled([give(a, await employee()), give(a, await employee())]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("isn't assigned while in repair, lost or retired; what someone holds is taken back first", async () => {
    const a = await piece(await item("asset"));
    const p = await employee();
    for (const status of ["repair", "lost", "retired"]) {
      await inv.setAssetStatus(o, a, { status });
      expect(await key(give(a, p), "conflict")).toBe(`inventory.error.assign_${status}`);
    }
    await inv.setAssetStatus(o, a, { status: "in_service" });
    expect(await field(give(a, p, { dueOn: addDays(TODAY, -1) }))).toEqual({ dueOn: "inventory.error.duePast" });
    expect(await key(give(a, randomUUID()), "not_found")).toBe("inventory.error.personGone");
    await give(a, p);
    for (const status of ["repair", "retired"]) expect(await key(inv.setAssetStatus(o, a, { status }), "conflict")).toBe("inventory.error.takeBackFirst");
    expect(await field(inv.setAssetStatus(o, a, { status: "lost" }))).toEqual({ note: "inventory.error.lostNote" });
    await inv.setAssetStatus(o, a, { status: "lost", note: "Left on a bus" });
    expect((await inv.getAsset(o, a)).history[0]).toMatchObject({ return_condition: null, return_note: "Left on a bus" });
  });

  it("has unique tags, and an edit doesn't overwrite someone else's", async () => {
    const i = await item("asset");
    const a = await piece(i);
    const { asset } = await inv.getAsset(o, a);
    expect(await field(inv.createAsset(o, { itemId: i, tag: asset.tag.toLowerCase(), condition: "good", locationId: store, requestKey: randomUUID() }))).toEqual({ tag: "inventory.error.tagUsed" });
    const edit = { tag: asset.tag, condition: "fair", locationId: lab, version: asset.version };
    await inv.updateAsset(o, a, edit);
    expect(await key(inv.updateAsset(o, a, edit), "conflict")).toBe("inventory.error.changed");
    expect((await inv.getAsset(o, a)).asset).toMatchObject({ location_id: lab, condition: "fair" });
  });

  it("an employee sees only what they hold; offboarding sees a number", async () => {
    const p = await employee();
    const mine = await member("teacher", p);
    const other = await member("staff", await employee());
    const a = await piece(await item("asset"));
    const { id } = await give(a, p, { dueOn: addDays(TODAY, 1) });
    expect(await inv.myEquipment(on(mine, 3))).toMatchObject([{ id, days_late: 2 }]);
    expect(await inv.myEquipment(other)).toEqual([]);
    expect(await inv.equipmentHeldByLeaver(o, p)).toBe(1);
    expect(await inv.equipmentHeldByLeaver(await member("hr_officer", null), p)).toBe(1);
    await expectCode(inv.equipmentHeldByLeaver(await member("services_officer", null), p), "forbidden");
    await expectCode(inv.equipmentHeldByLeaver(b, p), "not_found");
    await expectCode(inv.myEquipment(await member("services_officer", null)), "forbidden");
  });
});

describe("who can do what", () => {
  const calls = (c: WorkspaceCtx, id: string): Promise<unknown>[] => [
    inv.listLocations(c),
    inv.createLocation(c, {}),
    inv.renameLocation(c, id, {}),
    inv.setLocationArchived(c, id, true),
    inv.listItems(c),
    inv.inventorySummary(c),
    inv.createItem(c, {}),
    inv.updateItem(c, id, {}),
    inv.setItemArchived(c, id, true),
    inv.getItem(c, id),
    inv.findInventoryPeople(c, "ab"),
    inv.moveStock(c, {}),
    inv.stockCsv(c),
    inv.listAssets(c),
    inv.getAsset(c, id),
    inv.createAsset(c, {}),
    inv.updateAsset(c, id, {}),
    inv.setAssetStatus(c, id, {}),
    inv.assignAsset(c, {}),
    inv.takeBackAsset(c, {}),
  ];

  it("services officers manage it; librarians, teachers and learners can't", async () => {
    const officer = await member("services_officer", null);
    expect((await inv.listItems(officer)).total).toBeGreaterThan(0);
    expect(Object.keys((await inv.findInventoryPeople(officer, "employee"))[0]).sort()).toEqual(["detail", "display_name", "local_name", "number", "person_id"]);
    const student = await member("student", (await createStudent(o, { studentNumber: "S-1", displayName: "Learner", campusId: main })).personId);
    for (const c of [await member("librarian", await employee()), await member("teacher", await employee()), student]) for (const p of calls(c, store)) await expectCode(p, "forbidden");
    await expectCode(inv.myEquipment(student), "forbidden");
  });

  it("staff limited to a campus see and move only what is there", async () => {
    const c = await member("services_officer", null, north);
    const i = await item("stock", o, { reorderLevel: 2 });
    await move(i, "receive", store, 10);
    await move(i, "receive", far, 4);
    expect(await stockAt(i, c)).toEqual({ [far]: 4 });
    expect((await inv.getItem(c, i)).item.on_hand).toBe(4);
    expect((await inv.getItem(c, i)).movements.total).toBe(1);
    expect((await inv.listLocations(c)).map((l) => l.id)).toEqual([far]);
    await expectCode(move(i, "issue", store, 1, {}, c), "not_found");
    await expectCode(move(i, "transfer", far, 1, { toLocationId: store }, c), "not_found");
    await expectCode(move(i, "issue", far, 1, { personId: await employee(main) }, c), "not_found");
    await move(i, "issue", far, 1, { personId: await employee(north) }, c);
    expect(await key(inv.updateItem(c, i, { name: "Mine" }), "forbidden")).toBe("inventory.error.sharedItem");
    expect((await inv.stockCsv(c)).csv).not.toContain(",Lab,");
    // The other side of a transfer to a campus out of scope isn't named.
    await move(i, "transfer", store, 1, { toLocationId: far });
    expect((await inv.getItem(c, i)).movements.rows[0]).toMatchObject({ kind: "transfer_in", other_location: null });
    expect((await inv.getItem(o, i)).movements.rows.find((m) => m.kind === "transfer_in")!.other_location).toBe("Store");
    const a = await piece(await item("asset"), store);
    const { id } = await inv.assignAsset(o, { assetId: a, personId: await employee(), requestKey: randomUUID() });
    await expectCode(inv.getAsset(c, a), "not_found");
    await expectCode(inv.takeBackAsset(c, { assignmentId: id, condition: "good" }), "not_found");
    expect((await inv.listAssets(c)).rows.some((r) => r.id === a)).toBe(false);
    await expectCode(inv.createLocation(c, { name: "X", campusId: main, requestKey: randomUUID() }), "validation");
  });

  it("another institution's records are not found", async () => {
    const i = await item("stock");
    const k = await item("asset");
    const a = await piece(k);
    const p = await employee();
    const { id } = await inv.assignAsset(o, { assetId: a, personId: p, requestKey: randomUUID() });
    const storeB = await place("B store", (await listCampuses(b))[0].id, b);
    const stockB = await item("stock", b);
    const assetB = await piece(await item("asset", b), storeB, b);
    for (const call of [
      inv.getItem(b, i),
      inv.updateItem(b, i, { name: "x" }),
      inv.setItemArchived(b, i, true),
      move(i, "receive", storeB, 1, {}, b),
      move(stockB, "receive", store, 1, {}, b),
      inv.renameLocation(b, store, { name: "x" }),
      inv.setLocationArchived(b, store, true),
      inv.getAsset(b, a),
      inv.updateAsset(b, a, { tag: "x", condition: "good", locationId: storeB, version: 1 }),
      inv.setAssetStatus(b, a, { status: "lost" }),
      inv.createAsset(b, { itemId: k, tag: "x", condition: "good", locationId: storeB, requestKey: randomUUID() }),
      inv.takeBackAsset(b, { assignmentId: id, condition: "good" }),
      inv.assignAsset(b, { assetId: assetB, personId: p, requestKey: randomUUID() }),
    ])
      await expectCode(call, "not_found");
  });

  it("with the module off nobody gets in, not even the owner", async () => {
    const c: WorkspaceCtx = { ...o, isEmployee: true, institution: { ...o.institution, modules: { ...o.institution.modules, inventory: false } } };
    for (const p of [...calls(c, store), inv.myEquipment(c), inv.equipmentHeldByLeaver(c, store)]) expect(await key(p, "forbidden")).toBe("error.moduleDisabled");
  });
});

describe("demo seed and messages", () => {
  it("seeds once", async () => {
    const u = await makeUser("Owner S");
    await makeInstitution(u, "seed-inv");
    await systemQuery(`update institutions set modules = modules || '{"inventory": true}' where slug='seed-inv'`);
    const ctx = await ctxFor(u, "seed-inv", TODAY);
    const campusId = (await listCampuses(ctx))[0].id;
    const driverPersonId = (await createEmployee(ctx, { employeeNumber: "D-1", displayName: "Driver Demo", jobTitle: "Driver", isEducator: false, campusIds: [campusId], email: "", startDate: "2026-01-01" })).personId;
    for (let i = 0; i < 2; i++) await seedInventory({ today: TODAY, campusId, servicesOfficer: ctx, driverPersonId });
    expect((await inv.listItems(ctx)).total).toBe(6);
    expect(await inv.inventorySummary(ctx)).toEqual({ low: 1, overdue: 1, assigned: 2, repair: 1 });
  });
  it("has a Khmer draft with the same placeholders for every message, and every key in use exists", () => {
    const flat = (x: object, p = ""): [string, string][] => Object.entries(x).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v] as [string, string]] : flat(v as object, `${p}${k}.`)));
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    const kmMap = new Map(flat(km.inventory));
    const enList = flat(en.inventory);
    expect([...kmMap.keys()].sort()).toEqual(enList.map(([k]) => k).sort());
    for (const [k, v] of enList) expect(holes(kmMap.get(k)!), k).toBe(holes(v));
    const keys = new Set(enList.map(([k]) => `inventory.${k}`));
    const files = globSync("src/app/w/*/inventory/**/*.tsx");
    expect(files.length).toBeGreaterThan(8);
    for (const f of [...files, "src/server/services/inventory.ts"])
      for (const m of readFileSync(f, "utf8").matchAll(/"(inventory\.[a-zA-Z_]+\.[a-zA-Z_]+)"/g)) expect(keys.has(m[1]), `${f}: ${m[1]}`).toBe(true);
  });
});
