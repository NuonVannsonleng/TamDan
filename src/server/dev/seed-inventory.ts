// SYNTHETIC DEMO DATA (local development and tests only): stores and equipment of Sunrise Demo School.
//
// Two locations, three counted items (one is low) with receipts, issues, a transfer and a count
// correction, and tagged equipment: a radio the driver should have returned, a laptop the driver has
// for the year, a free laptop and a projector in repair. Running it again changes nothing.
import { randomUUID } from "node:crypto";
import { addDays } from "@/lib/dates";
import type { WorkspaceCtx } from "../access/context";
import { assignAsset, createAsset, createItem, createLocation, listItems, moveStock, setAssetStatus } from "../services/inventory";

export interface SeedInventoryIds {
  today: string;
  campusId: string;
  /** Context of the services officer (whole institution). The inventory module is on. */
  servicesOfficer: WorkspaceCtx;
  /** Bunthoeun Demo, the driver, who has an account and sees "My equipment". */
  driverPersonId: string;
}

export async function seedInventory(ids: SeedInventoryIds): Promise<void> {
  const { today, campusId, servicesOfficer, driverPersonId } = ids;
  if ((await listItems(servicesOfficer)).total > 0) return;
  const on = (daysAgo: number): WorkspaceCtx => ({ ...servicesOfficer, today: addDays(today, -daysAgo) });
  const place = async (name: string) => (await createLocation(servicesOfficer, { name, campusId, requestKey: randomUUID() })).id;
  const item = async (d: { name: string; code: string; category: string; kind: "stock" | "asset"; unit?: string; reorderLevel?: number }) => (await createItem(servicesOfficer, { ...d, requestKey: randomUUID() })).id;
  const move = (daysAgo: number, d: Record<string, unknown>) => moveStock(on(daysAgo), { ...d, requestKey: randomUUID() });
  const piece = async (itemId: string, tag: string, serialNumber: string, locationId: string, condition = "good") =>
    (await createAsset(servicesOfficer, { itemId, tag, serialNumber, locationId, condition, requestKey: randomUUID() })).id;

  const store = await place("Store room");
  const office = await place("Main office");

  const chalk = await item({ name: "Chalk, white", code: "ST-001", category: "Classroom", kind: "stock", unit: "box", reorderLevel: 10 });
  const paper = await item({ name: "Paper A4", code: "ST-002", category: "Office", kind: "stock", unit: "pack", reorderLevel: 15 });
  const balls = await item({ name: "Footballs", code: "ST-003", category: "Sport", kind: "stock", unit: "piece" });
  await move(30, { itemId: chalk, action: "receive", locationId: store, quantity: 40 });
  await move(18, { itemId: chalk, action: "issue", locationId: store, quantity: 32, reason: "Classrooms" });
  await move(28, { itemId: paper, action: "receive", locationId: store, quantity: 60 });
  await move(20, { itemId: paper, action: "transfer", locationId: store, toLocationId: office, quantity: 12 });
  await move(6, { itemId: paper, action: "count", locationId: office, quantity: 11, reason: "One pack was damaged by water" });
  await move(25, { itemId: balls, action: "receive", locationId: store, quantity: 8 });
  await move(4, { itemId: balls, action: "issue", locationId: store, quantity: 2, personId: driverPersonId, reason: "Away match" });

  const laptop = await item({ name: "Laptop", code: "EQ-001", category: "Computers", kind: "asset" });
  const radio = await item({ name: "Two-way radio", code: "EQ-002", category: "Transport", kind: "asset" });
  const projector = await item({ name: "Projector", code: "EQ-003", category: "Classroom", kind: "asset" });
  const laptop1 = await piece(laptop, "TD-LAP-01", "DEMO-SN-1001", office);
  await piece(laptop, "TD-LAP-02", "DEMO-SN-1002", office, "fair");
  const radio1 = await piece(radio, "TD-RAD-01", "DEMO-SN-2001", store);
  const projector1 = await piece(projector, "TD-PRO-01", "DEMO-SN-3001", store, "damaged");
  await assignAsset(on(40), { assetId: laptop1, personId: driverPersonId, requestKey: randomUUID() });
  await assignAsset(on(12), { assetId: radio1, personId: driverPersonId, dueOn: addDays(today, -5), requestKey: randomUUID() });
  await setAssetStatus(servicesOfficer, projector1, { status: "repair", note: "The lamp does not light" });
}
