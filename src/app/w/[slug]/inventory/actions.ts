"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import * as inventory from "@/server/services/inventory";

export async function findPeopleAction(slug: string, q: string) {
  return run(async () => inventory.findInventoryPeople(await actionWorkspace(slug), String(q)));
}

// ───────────── Items and stock ─────────────

export async function createItemAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.createItem(await actionWorkspace(o.slug), o));
}
export async function updateItemAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.updateItem(await actionWorkspace(o.slug), o.itemId, o));
}
export async function archiveItemAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.setItemArchived(await actionWorkspace(o.slug), o.itemId, o.archived === "1"));
}
export async function moveStockAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.moveStock(await actionWorkspace(o.slug), o));
}

// ───────────── Equipment ─────────────

export async function createAssetAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.createAsset(await actionWorkspace(o.slug), o));
}
export async function updateAssetAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.updateAsset(await actionWorkspace(o.slug), o.assetId, o));
}
export async function assetStatusAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.setAssetStatus(await actionWorkspace(o.slug), o.assetId, o));
}
export async function assignAssetAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.assignAsset(await actionWorkspace(o.slug), o));
}
export async function takeBackAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.takeBackAsset(await actionWorkspace(o.slug), o));
}

// ───────────── Locations ─────────────

export async function createLocationAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.createLocation(await actionWorkspace(o.slug), o));
}
export async function renameLocationAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.renameLocation(await actionWorkspace(o.slug), o.locationId, o));
}
export async function archiveLocationAction(fd: FormData) {
  const o = formObject(fd);
  return run(async () => inventory.setLocationArchived(await actionWorkspace(o.slug), o.locationId, o.archived === "1"));
}
