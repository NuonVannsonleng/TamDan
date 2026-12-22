// Inventory: counted stock and individually tagged equipment, per location (phase 4).
// - Quantity on hand is always the sum of movements. Movements are never edited or deleted; a wrong
//   count is put right with a correction that says why.
// - Every movement of an item happens under a lock on the item row, so two people can't take the
//   last one. Equipment is assigned, taken back and changed under a lock on the equipment row.
// - Items are shared by the whole institution; locations belong to a campus, and staff limited to a
//   campus see and move only what is at their own locations.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { toCsv } from "@/lib/csv";
import { daysBetween, isIsoDate } from "@/lib/dates";
import { audit } from "./audit";
import { HAS_LEFT, PERSON_COLS, PERSON_JOINS, type Paged } from "./library";
import { findServicePeople, servicePerson, type PersonKind, type ServicePerson } from "./service-people";

export const INVENTORY_PAGE_SIZE = 50;
const P = "inventory.manage" as const;
const KINDS: PersonKind[] = ["learner", "employee"];
const uuid = z.string().uuid();

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}
const text = (max: number) => z.string("v.required").trim().min(1, "v.required").max(max, "v.invalid").transform((v) => v.normalize("NFC"));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "v.invalid")
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null));
const blankToNull = (v: unknown) => (v === "" || v === undefined ? null : v);
const optDate = z.preprocess(blankToNull, z.union([z.null(), z.string().refine(isIsoDate)], "v.date"));
const optUuid = z.preprocess(blankToNull, z.union([z.null(), uuid], "v.invalid"));
const requestKey = z.string().min(8).max(100);
const likeTerm = (q: string | undefined) => {
  const v = (q ?? "").trim().slice(0, 100).normalize("NFC");
  return v ? `%${v.replace(/[\\%_]/g, "\\$&")}%` : null;
};
const idOrNull = (v: string | undefined | null) => (v && uuid.safeParse(v).success ? v : null);
const pageOf = (n: number | undefined) => (n && Number.isInteger(n) && n > 0 ? Math.min(n, 100_000) : 1);
const limitTo = (page: number) => `limit ${INVENTORY_PAGE_SIZE} offset ${(page - 1) * INVENTORY_PAGE_SIZE}`;
const need = (id: string) => {
  if (!uuid.safeParse(id).success) throw notFound();
};
function assertStaff(ctx: WorkspaceCtx) {
  assertModule(ctx, "inventory");
  assertCan(ctx, P);
}

// ───────────── Locations ─────────────

export interface LocationRow {
  id: string;
  name: string;
  campus_id: string;
  campus_name: string;
  archived_at: Date | null;
  /** Items with stock here, and equipment kept here (not lost or retired). */
  stock_items: number;
  equipment: number;
}

export async function listLocations(ctx: WorkspaceCtx, f: { archived?: boolean } = {}): Promise<LocationRow[]> {
  assertStaff(ctx);
  return ctxTx(ctx, (tx) =>
    many<LocationRow>(
      tx,
      `select l.id, l.name, l.campus_id, c.name as campus_name, l.archived_at,
              (select count(*)::int from (select 1 from inventory_movements m where m.location_id=l.id group by m.item_id having sum(m.quantity) <> 0) x) as stock_items,
              (select count(*)::int from inventory_assets a where a.location_id=l.id and a.status in ('in_service','repair')) as equipment
         from inventory_locations l join campuses c on c.id=l.campus_id
        where ($1::uuid[] is null or l.campus_id = any($1)) and ($2::boolean or l.archived_at is null)
        order by l.archived_at is not null, c.is_default desc, c.name, lower(l.name)`,
      [campusScope(ctx, P), !!f.archived],
    ),
  );
}

/** The form's request key becomes the record id, so pressing twice adds one location. */
export async function createLocation(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertStaff(ctx);
  const d = parse(z.object({ name: text(80), campusId: z.string("v.required").uuid("v.required"), requestKey: uuid }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      if (!inCampusScope(ctx, P, d.campusId) || !(await one(tx, "select 1 from campuses where id=$1 and archived_at is null", [d.campusId]))) throw invalid({ campusId: "inventory.error.campus" });
      const old = await one<{ name: string; campus_id: string }>(tx, "select name, campus_id from inventory_locations where id=$1", [d.requestKey]);
      if (old) {
        if (old.name !== d.name || old.campus_id !== d.campusId) throw conflict("inventory.error.requestReused");
        return { id: d.requestKey };
      }
      await tx.query("insert into inventory_locations (id, institution_id, campus_id, name) values ($1,$2,$3,$4)", [d.requestKey, ctx.institution.id, d.campusId, d.name]);
      await audit(tx, ctx.institution.id, "inventory.location_created", "inventory_location", d.requestKey, { campusId: d.campusId });
      return { id: d.requestKey };
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_locations_name_uq")) throw invalid({ name: "inventory.error.locationName" });
    if (isUniqueViolation(e)) throw conflict("inventory.error.requestReused");
    throw e;
  }
}

/** A location in scope, locked so it can't be archived while something is put there. */
async function openLocation(tx: Queryable, ctx: WorkspaceCtx, id: string, field: string): Promise<{ id: string; campus_id: string }> {
  const l = await one<{ id: string; campus_id: string; archived_at: Date | null }>(tx, "select id, campus_id, archived_at from inventory_locations where id=$1 for key share", [id]);
  if (!l || !inCampusScope(ctx, P, l.campus_id)) throw notFound();
  if (l.archived_at) throw invalid({ [field]: "inventory.error.locationArchived" });
  return l;
}

export async function renameLocation(ctx: WorkspaceCtx, id: string, input: unknown): Promise<void> {
  assertStaff(ctx);
  need(id);
  const d = parse(z.object({ name: text(80) }), input);
  try {
    await ctxTx(ctx, async (tx) => {
      await openLocation(tx, ctx, id, "name");
      await tx.query("update inventory_locations set name=$2 where id=$1", [id, d.name]);
      await audit(tx, ctx.institution.id, "inventory.location_renamed", "inventory_location", id, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_locations_name_uq")) throw invalid({ name: "inventory.error.locationName" });
    throw e;
  }
}

export async function setLocationArchived(ctx: WorkspaceCtx, id: string, archived: boolean): Promise<void> {
  assertStaff(ctx);
  need(id);
  try {
    await ctxTx(ctx, async (tx) => {
      const l = await one<{ campus_id: string; archived_at: Date | null }>(tx, "select campus_id, archived_at from inventory_locations where id=$1 for update", [id]);
      if (!l || !inCampusScope(ctx, P, l.campus_id)) throw notFound();
      if (!!l.archived_at === archived) return;
      if (archived) {
        const used = await one(
          tx,
          `select 1 where exists (select 1 from inventory_movements where location_id=$1 group by item_id having sum(quantity) <> 0)
                      or exists (select 1 from inventory_assets where location_id=$1 and status in ('in_service','repair'))`,
          [id],
        );
        if (used) throw conflict("inventory.error.locationInUse");
      }
      await tx.query(`update inventory_locations set archived_at=${archived ? "now()" : "null"} where id=$1`, [id]);
      await audit(tx, ctx.institution.id, archived ? "inventory.location_archived" : "inventory.location_restored", "inventory_location", id, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_locations_name_uq")) throw conflict("inventory.error.locationName");
    throw e;
  }
}

// ───────────── Items ─────────────

export type ItemKind = "stock" | "asset";
export interface ItemRow {
  id: string;
  name: string;
  code: string | null;
  category: string | null;
  kind: ItemKind;
  unit: string;
  reorder_level: number | null;
  archived_at: Date | null;
  /** Stock: units on hand. Equipment: pieces not lost or retired. In the campuses shown. */
  on_hand: number;
  /** Equipment with someone now. */
  assigned: number;
  low: boolean;
}
export interface ItemFilters {
  q?: string;
  kind?: string;
  campusId?: string;
  category?: string;
  low?: boolean;
  archived?: boolean;
  page?: number;
}

/** Stock at or below its reorder level counts as low, within the campuses shown. $1 scope, $2 campus. */
const ITEMS = `
  select i.id, i.name, i.code, i.category, i.kind, i.unit, i.reorder_level, i.archived_at, q.on_hand, q.assigned,
         (i.kind='stock' and i.archived_at is null and i.reorder_level is not null and q.on_hand <= i.reorder_level) as low
    from inventory_items i
    cross join lateral (
      select case when i.kind='stock'
               then (select coalesce(sum(m.quantity),0)::bigint from inventory_movements m join inventory_locations l on l.id=m.location_id
                      where m.item_id=i.id and ($1::uuid[] is null or l.campus_id = any($1)) and ($2::uuid is null or l.campus_id=$2))
               else (select count(*) from inventory_assets a join inventory_locations l on l.id=a.location_id
                      where a.item_id=i.id and a.status in ('in_service','repair') and ($1::uuid[] is null or l.campus_id = any($1)) and ($2::uuid is null or l.campus_id=$2)) end as on_hand,
             case when i.kind='asset'
               then (select count(*)::int from inventory_asset_assignments s join inventory_assets a on a.id=s.asset_id join inventory_locations l on l.id=a.location_id
                      where a.item_id=i.id and s.returned_on is null and ($1::uuid[] is null or l.campus_id = any($1)) and ($2::uuid is null or l.campus_id=$2)) else 0 end as assigned) q`;

export async function listItems(ctx: WorkspaceCtx, f: ItemFilters = {}): Promise<Paged<ItemRow> & { categories: string[] }> {
  assertStaff(ctx);
  const page = pageOf(f.page);
  const from = `from (${ITEMS}) x where (x.archived_at is not null) = $3::boolean and ($4::text is null or x.kind=$4) and ($5::text is null or lower(x.category)=lower($5))
      and (not $6::boolean or x.low) and ($7::text is null or x.name ilike $7 or x.code ilike $7 or x.category ilike $7
           or exists (select 1 from inventory_assets a join inventory_locations l on l.id=a.location_id where a.item_id=x.id and (a.tag ilike $7 or a.serial_number ilike $7) and ($1::uuid[] is null or l.campus_id = any($1))))`;
  const params = [campusScope(ctx, P), idOrNull(f.campusId), !!f.archived, f.kind === "stock" || f.kind === "asset" ? f.kind : null, f.category?.trim() || null, !!f.low, likeTerm(f.q)];
  return ctxTx(ctx, async (tx) => ({
    total: (await one<{ n: number }>(tx, `select count(*)::int as n ${from}`, params))!.n,
    rows: await many<ItemRow>(tx, `select x.* ${from} order by x.low desc, lower(x.name), x.id ${limitTo(page)}`, params),
    categories: (await many<{ c: string }>(tx, "select min(category) as c from inventory_items where archived_at is null and category is not null group by lower(category) order by 1")).map((r) => r.c),
    page,
    pageSize: INVENTORY_PAGE_SIZE,
  }));
}

export interface InventorySummary {
  low: number;
  overdue: number;
  assigned: number;
  repair: number;
}
export async function inventorySummary(ctx: WorkspaceCtx): Promise<InventorySummary> {
  assertStaff(ctx);
  const scope = campusScope(ctx, P);
  return ctxTx(ctx, async (tx) => {
    const low = await one<{ n: number }>(tx, `select count(*)::int as n from (${ITEMS}) x where x.low`, [scope, null]);
    const a = await one<Omit<InventorySummary, "low">>(
      tx,
      `select count(*) filter (where s.id is not null)::int as assigned, count(*) filter (where s.due_on < $1)::int as overdue, count(*) filter (where a.status='repair')::int as repair
         from inventory_assets a join inventory_locations l on l.id=a.location_id left join inventory_asset_assignments s on s.asset_id=a.id and s.returned_on is null
        where $2::uuid[] is null or l.campus_id = any($2)`,
      [ctx.today, scope],
    );
    return { low: low!.n, ...a! };
  });
}

const itemFields = {
  name: text(200),
  code: optText(60),
  category: optText(80),
  unit: z
    .string()
    .trim()
    .max(30, "v.invalid")
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : "piece")),
  reorderLevel: z.preprocess(blankToNull, z.union([z.null(), z.coerce.number().int().min(0).max(1_000_000)], "inventory.error.wholeNumber")),
};

export async function createItem(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  assertStaff(ctx);
  const d = parse(z.object({ ...itemFields, kind: z.enum(["stock", "asset"], "v.required"), requestKey: uuid }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const old = await one<{ name: string; kind: string }>(tx, "select name, kind from inventory_items where id=$1", [d.requestKey]);
      if (old) {
        if (old.name !== d.name || old.kind !== d.kind) throw conflict("inventory.error.requestReused");
        return { id: d.requestKey, replayed: true };
      }
      await tx.query("insert into inventory_items (id, institution_id, name, code, category, kind, unit, reorder_level, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [
        d.requestKey,
        ctx.institution.id,
        d.name,
        d.code,
        d.category,
        d.kind,
        d.unit,
        d.kind === "stock" ? d.reorderLevel : null,
        ctx.user.id,
      ]);
      await audit(tx, ctx.institution.id, "inventory.item_created", "inventory_item", d.requestKey, { kind: d.kind });
      return { id: d.requestKey, replayed: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_items_code_uq")) throw invalid({ code: "inventory.error.codeUsed" });
    if (isUniqueViolation(e)) throw conflict("inventory.error.requestReused");
    throw e;
  }
}

interface LockedItem {
  id: string;
  name: string;
  kind: ItemKind;
  archived_at: Date | null;
}
async function lockItem(tx: Queryable, itemId: string): Promise<LockedItem> {
  const i = await one<LockedItem>(tx, "select id, name, kind, archived_at from inventory_items where id=$1 for update", [itemId]);
  if (!i) throw notFound();
  return i;
}

/** Items are shared by all campuses: someone limited to a campus can't change one that others also have. */
async function heldElsewhere(tx: Queryable, ctx: WorkspaceCtx, itemId: string): Promise<boolean> {
  const scope = campusScope(ctx, P);
  if (!scope) return false;
  return !!(await one(
    tx,
    `select 1 where exists (select 1 from inventory_movements m join inventory_locations l on l.id=m.location_id where m.item_id=$1 and not l.campus_id = any($2::uuid[]) group by m.location_id having sum(m.quantity) <> 0)
                 or exists (select 1 from inventory_assets a join inventory_locations l on l.id=a.location_id where a.item_id=$1 and a.status in ('in_service','repair') and not l.campus_id = any($2::uuid[]))`,
    [itemId, scope],
  ));
}

export async function updateItem(ctx: WorkspaceCtx, itemId: string, input: unknown): Promise<void> {
  assertStaff(ctx);
  need(itemId);
  const d = parse(z.object(itemFields), input);
  try {
    await ctxTx(ctx, async (tx) => {
      const i = await lockItem(tx, itemId);
      if (await heldElsewhere(tx, ctx, itemId)) throw forbidden("inventory.error.sharedItem");
      await tx.query("update inventory_items set name=$2, code=$3, category=$4, unit=$5, reorder_level=$6, updated_at=now() where id=$1", [itemId, d.name, d.code, d.category, d.unit, i.kind === "stock" ? d.reorderLevel : null]);
      await audit(tx, ctx.institution.id, "inventory.item_updated", "inventory_item", itemId, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_items_code_uq")) throw invalid({ code: "inventory.error.codeUsed" });
    throw e;
  }
}

export async function setItemArchived(ctx: WorkspaceCtx, itemId: string, archived: boolean): Promise<void> {
  assertStaff(ctx);
  need(itemId);
  try {
    await ctxTx(ctx, async (tx) => {
      const i = await lockItem(tx, itemId);
      if (!!i.archived_at === archived) return;
      if (await heldElsewhere(tx, ctx, itemId)) throw forbidden("inventory.error.sharedItem");
      if (archived) {
        if (await one(tx, "select 1 from inventory_movements where item_id=$1 group by location_id having sum(quantity) <> 0 limit 1", [itemId])) throw conflict("inventory.error.archiveStock");
        if (await one(tx, "select 1 from inventory_assets where item_id=$1 and status in ('in_service','repair') limit 1", [itemId])) throw conflict("inventory.error.archiveEquipment");
      }
      await tx.query(`update inventory_items set archived_at=${archived ? "now()" : "null"}, updated_at=now() where id=$1`, [itemId]);
      await audit(tx, ctx.institution.id, archived ? "inventory.item_archived" : "inventory.item_restored", "inventory_item", itemId, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_items_code_uq")) throw conflict("inventory.error.codeUsed");
    throw e;
  }
}

export interface StockLine {
  location_id: string;
  location_name: string;
  campus_name: string;
  on_hand: number;
}
/** Someone who was issued more of this item than they returned. */
export interface StockHolder {
  person_id: string;
  display_name: string;
  number: string;
  outstanding: number;
}
export interface MovementRow {
  id: string;
  kind: "receive" | "issue" | "return" | "transfer_in" | "transfer_out" | "count_correction";
  quantity: number;
  moved_on: string;
  created_at: Date;
  reason: string | null;
  location_name: string;
  /** The other side of a transfer; null when it is at a campus outside the caller's scope. */
  other_location: string | null;
  person_name: string | null;
  recorded_by: string;
}

export async function getItem(ctx: WorkspaceCtx, itemId: string, f: { page?: number } = {}) {
  assertStaff(ctx);
  need(itemId);
  const scope = campusScope(ctx, P);
  const page = pageOf(f.page);
  return ctxTx(ctx, async (tx) => {
    const item = await one<ItemRow>(tx, `select x.* from (${ITEMS}) x where x.id=$3`, [scope, null, itemId]);
    if (!item) throw notFound();
    const inScope = "m.item_id=$1 and ($2::uuid[] is null or l.campus_id = any($2))";
    const stock = await many<StockLine>(
      tx,
      `select l.id as location_id, l.name as location_name, c.name as campus_name, sum(m.quantity)::bigint as on_hand
         from inventory_movements m join inventory_locations l on l.id=m.location_id join campuses c on c.id=l.campus_id
        where ${inScope} group by l.id, l.name, c.name having sum(m.quantity) <> 0 order by c.name, lower(l.name)`,
      [itemId, scope],
    );
    const holders = await many<StockHolder>(tx, `${OUTSTANDING} order by lower(p.display_name)`, [ctx.today, itemId, scope, null]);
    const total = await one<{ n: number }>(tx, `select count(*)::int as n from inventory_movements m join inventory_locations l on l.id=m.location_id where ${inScope}`, [itemId, scope]);
    const movements = await many<MovementRow>(
      tx,
      `select m.id, m.kind, m.quantity, m.moved_on, m.created_at, m.reason, l.name as location_name, p.display_name as person_name, u.display_name as recorded_by,
              (select l2.name from inventory_movements m2 join inventory_locations l2 on l2.id=m2.location_id
                where m2.transfer_id=m.transfer_id and m2.id <> m.id and ($2::uuid[] is null or l2.campus_id = any($2))) as other_location
         from inventory_movements m join inventory_locations l on l.id=m.location_id join users u on u.id=m.recorded_by left join people p on p.id=m.person_id
        where ${inScope} order by m.created_at desc, m.id desc ${limitTo(page)}`,
      [itemId, scope],
    );
    return { item, stock, holders, movements: { rows: movements, total: total!.n, page, pageSize: INVENTORY_PAGE_SIZE }, canEdit: !(await heldElsewhere(tx, ctx, itemId)) };
  });
}

// ───────────── Stock movements ─────────────

/** $1 today, $2 item, $3 campuses, $4 one person or null. */
const OUTSTANDING = `
  select o.person_id, o.outstanding, x.display_name, x.number
    from (select m.person_id, -sum(m.quantity)::bigint as outstanding from inventory_movements m join inventory_locations l on l.id=m.location_id
           where m.item_id=$2 and m.kind in ('issue','return') and m.person_id is not null and ($3::uuid[] is null or l.campus_id = any($3)) and ($4::uuid is null or m.person_id=$4)
           group by m.person_id having sum(m.quantity) < 0) o
    join people p on p.id=o.person_id
    cross join lateral (select ${PERSON_COLS()} from (select 1) one left join student_profiles sp on sp.person_id=o.person_id left join employee_profiles ep on ep.person_id=o.person_id) x`;

const onHand = async (tx: Queryable, itemId: string, locationId: string) =>
  (await one<{ n: number }>(tx, "select coalesce(sum(quantity),0)::bigint as n from inventory_movements where item_id=$1 and location_id=$2", [itemId, locationId]))!.n;

export async function findInventoryPeople(ctx: WorkspaceCtx, q: string) {
  assertStaff(ctx);
  return (await findServicePeople(ctx, P, q, KINDS)).map(({ person_id, display_name, local_name, number, detail }) => ({ person_id, display_name, local_name, number, detail }));
}

export const STOCK_ACTIONS = ["receive", "issue", "return", "transfer", "count"] as const;
export type StockAction = (typeof STOCK_ACTIONS)[number];

const moveSchema = z.object({
  itemId: uuid,
  action: z.enum(STOCK_ACTIONS, "v.required"),
  locationId: z.string("v.required").uuid("v.required"),
  toLocationId: optUuid,
  /** Units moved; for a count, the number actually found. */
  quantity: z.preprocess((v) => (v === "" || v === undefined || v === null ? NaN : v), z.coerce.number("inventory.error.wholeNumber").int("inventory.error.wholeNumber").min(0, "inventory.error.wholeNumber").max(1_000_000, "inventory.error.wholeNumber")),
  personId: optUuid,
  reason: optText(300),
  movedOn: optDate,
  requestKey,
});
interface Line {
  kind: MovementRow["kind"];
  location_id: string;
  quantity: number;
}

/**
 * Receive, issue, return, transfer or count. Stock never goes below zero: the check and the
 * movement happen under a lock on the item. The same request key returns the first result.
 */
export async function moveStock(ctx: WorkspaceCtx, input: unknown): Promise<{ onHand: number; recorded: boolean; replayed: boolean }> {
  assertStaff(ctx);
  const d = parse(moveSchema, input);
  const to = d.action === "transfer" ? d.toLocationId : null;
  const personId = d.action === "issue" || d.action === "return" ? d.personId : null;
  const movedOn = d.action === "count" ? ctx.today : (d.movedOn ?? ctx.today);
  if (d.action !== "count" && d.quantity < 1) throw invalid({ quantity: "inventory.error.atLeastOne" });
  if (d.action === "count" && !d.reason) throw invalid({ reason: "inventory.error.countReason" });
  if (d.action === "transfer" && !to) throw invalid({ toLocationId: "v.required" });
  if (to === d.locationId) throw invalid({ toLocationId: "inventory.error.sameLocation" });
  if (movedOn > ctx.today) throw invalid({ movedOn: "inventory.error.future" });

  try {
    return await ctxTx(ctx, async (tx) => {
      const item = await lockItem(tx, d.itemId);
      if (item.kind !== "stock") throw notFound();
      const from = await openLocation(tx, ctx, d.locationId, "locationId");
      if (to) await openLocation(tx, ctx, to, "toLocationId");
      const q = d.quantity;
      const lines = (counted: number): Line[] =>
        d.action === "receive"
          ? [{ kind: "receive", location_id: from.id, quantity: q }]
          : d.action === "return"
            ? [{ kind: "return", location_id: from.id, quantity: q }]
            : d.action === "issue"
              ? [{ kind: "issue", location_id: from.id, quantity: -q }]
              : d.action === "transfer"
                ? [
                    { kind: "transfer_out", location_id: from.id, quantity: -q },
                    { kind: "transfer_in", location_id: to!, quantity: q },
                  ]
                : [{ kind: "count_correction", location_id: from.id, quantity: q - counted }];

      const old = await many<Line & { item_id: string; person_id: string | null; reason: string | null; moved_on: string; before: number }>(
        tx,
        `select m.kind, m.location_id, m.quantity, m.item_id, m.person_id, m.reason, m.moved_on,
                (select coalesce(sum(b.quantity),0)::bigint from inventory_movements b where b.item_id=m.item_id and b.location_id=m.location_id and (b.created_at, b.id) < (m.created_at, m.id)) as before
           from inventory_movements m where m.request_key=$1`,
        [d.requestKey],
      );
      if (old.length) {
        const want = lines(old[0].before);
        const same =
          old.length === want.length &&
          old.every((o) => o.item_id === item.id && o.person_id === personId && o.reason === d.reason && (d.action === "count" || o.moved_on === movedOn) && want.some((w) => w.kind === o.kind && w.location_id === o.location_id && w.quantity === o.quantity));
        if (!same) throw conflict("inventory.error.requestReused");
        return { onHand: await onHand(tx, item.id, from.id), recorded: true, replayed: true };
      }
      if (item.archived_at) throw conflict("inventory.error.itemArchived");

      const before = await onHand(tx, item.id, from.id);
      const add = lines(before);
      if (before + add[0].quantity < 0) throw new AppError("conflict", "inventory.error.notEnough", { quantity: "inventory.error.notEnough" }, { onHand: before });
      if (add[0].quantity === 0) return { onHand: before, recorded: false, replayed: false };
      if (personId && d.action === "issue") await servicePerson(tx, ctx, P, personId, KINDS);
      if (personId && d.action === "return") {
        // Someone who has left can still bring things back.
        const o = await one<StockHolder>(tx, OUTSTANDING, [ctx.today, item.id, campusScope(ctx, P), personId]);
        if (!o) throw notFound("inventory.error.notIssued");
        if (o.outstanding < q) throw invalid({ quantity: "inventory.error.moreThanIssued" });
      }
      const transferId = to ? randomUUID() : null;
      for (const l of add)
        await tx.query(
          "insert into inventory_movements (institution_id, item_id, location_id, kind, quantity, person_id, reason, transfer_id, moved_on, request_key, recorded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
          [ctx.institution.id, item.id, l.location_id, l.kind, l.quantity, personId, d.reason, transferId, movedOn, d.requestKey, ctx.user.id],
        );
      if (d.action === "count") await audit(tx, ctx.institution.id, "inventory.count_corrected", "inventory_item", item.id, { locationId: from.id, difference: add[0].quantity });
      return { onHand: before + add[0].quantity, recorded: true, replayed: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "request_key")) throw conflict("inventory.error.requestReused");
    throw e;
  }
}

/** Stock on hand per item and location, for the caller's campuses. */
export async function stockCsv(ctx: WorkspaceCtx): Promise<{ filename: string; csv: string }> {
  assertStaff(ctx);
  return ctxTx(ctx, async (tx) => {
    const rows = await many<{ name: string; code: string | null; category: string | null; campus: string; location: string; on_hand: number; unit: string; reorder_level: number | null }>(
      tx,
      `select i.name, i.code, i.category, c.name as campus, l.name as location, sum(m.quantity)::bigint as on_hand, i.unit, i.reorder_level
         from inventory_movements m join inventory_items i on i.id=m.item_id join inventory_locations l on l.id=m.location_id join campuses c on c.id=l.campus_id
        where i.archived_at is null and ($1::uuid[] is null or l.campus_id = any($1))
        group by i.id, c.id, l.id having sum(m.quantity) <> 0 order by lower(i.name), i.id, c.name, lower(l.name)`,
      [campusScope(ctx, P)],
    );
    await audit(tx, ctx.institution.id, "export.stock_on_hand", null, null, { rows: rows.length });
    return {
      filename: `stock-on-hand-${ctx.institution.slug}-${ctx.today}.csv`,
      csv: toCsv(
        ["item", "code", "category", "campus", "location", "on_hand", "unit", "item_reorder_level"],
        rows.map((r) => [r.name, r.code, r.category, r.campus, r.location, r.on_hand, r.unit, r.reorder_level]),
      ),
    };
  });
}

// ───────────── Equipment ─────────────

export const CONDITIONS = ["good", "fair", "damaged"] as const;
export const ASSET_STATUSES = ["in_service", "repair", "lost", "retired"] as const;
export type Condition = (typeof CONDITIONS)[number];
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export interface AssetRow {
  id: string;
  item_id: string;
  item_name: string;
  tag: string;
  serial_number: string | null;
  condition: Condition;
  status: AssetStatus;
  note: string | null;
  version: number;
  location_id: string;
  location_name: string;
  campus_id: string;
  campus_name: string;
  assignment: { id: string; person_id: string; name: string; number: string; detail: string | null; left: boolean; assigned_on: string; due_on: string | null } | null;
  /** 0 when nothing is overdue. */
  days_late: number;
}
/** $1 today, $2 scope. */
const ASSETS = `
  select a.id, a.item_id, i.name as item_name, a.tag, a.serial_number, a.condition, a.status, a.note, a.version, a.location_id, l.name as location_name, l.campus_id, c.name as campus_name,
         s.due_on, s.id as assignment_id, w.w as assignment, coalesce(greatest(0, $1::date - s.due_on), 0) as days_late
    from inventory_assets a join inventory_items i on i.id=a.item_id join inventory_locations l on l.id=a.location_id join campuses c on c.id=l.campus_id
    left join inventory_asset_assignments s on s.asset_id=a.id and s.returned_on is null
    left join lateral (select json_build_object('id', s.id, 'person_id', s.person_id, 'name', y.display_name, 'number', y.number, 'detail', y.detail, 'left', y.gone, 'assigned_on', s.assigned_on, 'due_on', s.due_on) as w
                         from (select ${PERSON_COLS()}, ${HAS_LEFT} as gone from (select 1) one ${PERSON_JOINS("s.person_id")}) y) w on true
   where ($2::uuid[] is null or l.campus_id = any($2))`;
const assetRow = ({ due_on: _d, assignment_id: _a, ...r }: AssetRow & { due_on: unknown; assignment_id: unknown }): AssetRow => r;

export interface AssetFilters {
  q?: string;
  itemId?: string;
  campusId?: string;
  status?: string;
  state?: string;
  page?: number;
}
/** Equipment with who has it. `state`: assigned, free or overdue. Overdue returns come first. */
export async function listAssets(ctx: WorkspaceCtx, f: AssetFilters = {}): Promise<Paged<AssetRow>> {
  assertStaff(ctx);
  const page = pageOf(f.page);
  const state = { assigned: "x.assignment_id is not null", free: "x.assignment_id is null and x.status='in_service'", overdue: "x.days_late > 0" }[f.state ?? ""] ?? "true";
  const from = `from (${ASSETS}) x where ${state} and ($3::uuid is null or x.campus_id=$3) and ($4::text is null or x.status=$4) and ($5::uuid is null or x.item_id=$5)
      and ($6::text is null or x.tag ilike $6 or x.serial_number ilike $6 or x.item_name ilike $6 or x.assignment->>'name' ilike $6 or x.assignment->>'number' ilike $6)`;
  const params = [ctx.today, campusScope(ctx, P), idOrNull(f.campusId), ASSET_STATUSES.find((s) => s === f.status) ?? null, idOrNull(f.itemId), likeTerm(f.q)];
  return ctxTx(ctx, async (tx) => ({
    total: (await one<{ n: number }>(tx, `select count(*)::int as n ${from}`, params))!.n,
    rows: (await many<Parameters<typeof assetRow>[0]>(tx, `select x.* ${from} order by x.days_late desc, lower(x.item_name), lower(x.tag) ${limitTo(page)}`, params)).map(assetRow),
    page,
    pageSize: INVENTORY_PAGE_SIZE,
  }));
}

const readAsset = async (tx: Queryable, ctx: WorkspaceCtx, id: string) => {
  const r = await one<Parameters<typeof assetRow>[0]>(tx, `select x.* from (${ASSETS}) x where x.id=$3`, [ctx.today, campusScope(ctx, P), id]);
  if (!r) throw notFound();
  return assetRow(r);
};
/** Lock the equipment row, then read it with its current holder. */
async function lockAsset(tx: Queryable, ctx: WorkspaceCtx, id: string): Promise<AssetRow> {
  need(id);
  await one(tx, "select id from inventory_assets where id=$1 for update", [id]);
  return readAsset(tx, ctx, id);
}

export interface AssetHistoryRow {
  id: string;
  name: string;
  number: string;
  assigned_on: string;
  due_on: string | null;
  returned_on: string | null;
  return_condition: Condition | null;
  return_note: string | null;
}
export async function getAsset(ctx: WorkspaceCtx, assetId: string): Promise<{ asset: AssetRow; history: AssetHistoryRow[] }> {
  assertStaff(ctx);
  need(assetId);
  return ctxTx(ctx, async (tx) => ({
    asset: await readAsset(tx, ctx, assetId),
    history: await many<AssetHistoryRow>(
      tx,
      `select s.id, y.display_name as name, y.number, s.assigned_on, s.due_on, s.returned_on, s.return_condition, s.return_note
         from inventory_asset_assignments s cross join lateral (select ${PERSON_COLS()} from (select 1) one ${PERSON_JOINS("s.person_id")}) y
        where s.asset_id=$2 and s.returned_on is not null order by s.returned_on desc, s.created_at desc limit 100`,
      [ctx.today, assetId],
    ),
  }));
}

const assetFields = {
  tag: text(60),
  serialNumber: optText(100),
  condition: z.enum(CONDITIONS, "v.required"),
  locationId: z.string("v.required").uuid("v.required"),
  note: optText(500),
};

export async function createAsset(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  assertStaff(ctx);
  const d = parse(z.object({ ...assetFields, itemId: uuid, requestKey: uuid }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const item = await lockItem(tx, d.itemId);
      if (item.kind !== "asset") throw notFound();
      const old = await one<{ item_id: string; tag: string }>(tx, "select item_id, tag from inventory_assets where id=$1", [d.requestKey]);
      if (old) {
        if (old.item_id !== d.itemId || old.tag !== d.tag) throw conflict("inventory.error.requestReused");
        return { id: d.requestKey, replayed: true };
      }
      if (item.archived_at) throw conflict("inventory.error.itemArchived");
      await openLocation(tx, ctx, d.locationId, "locationId");
      await tx.query("insert into inventory_assets (id, institution_id, item_id, location_id, tag, serial_number, condition, note) values ($1,$2,$3,$4,$5,$6,$7,$8)", [d.requestKey, ctx.institution.id, d.itemId, d.locationId, d.tag, d.serialNumber, d.condition, d.note]);
      await audit(tx, ctx.institution.id, "inventory.equipment_added", "inventory_asset", d.requestKey, { itemId: d.itemId });
      return { id: d.requestKey, replayed: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_assets_tag_uq")) throw invalid({ tag: "inventory.error.tagUsed" });
    if (isUniqueViolation(e)) throw conflict("inventory.error.requestReused");
    throw e;
  }
}

const version = z.coerce.number().int().min(1);

export async function updateAsset(ctx: WorkspaceCtx, assetId: string, input: unknown): Promise<void> {
  assertStaff(ctx);
  const d = parse(z.object({ ...assetFields, version }), input);
  try {
    await ctxTx(ctx, async (tx) => {
      const a = await lockAsset(tx, ctx, assetId);
      if (a.version !== d.version) throw conflict("inventory.error.changed");
      if (d.locationId !== a.location_id) await openLocation(tx, ctx, d.locationId, "locationId");
      await tx.query("update inventory_assets set tag=$2, serial_number=$3, condition=$4, location_id=$5, note=$6, version=version+1 where id=$1", [a.id, d.tag, d.serialNumber, d.condition, d.locationId, d.note]);
      await audit(tx, ctx.institution.id, "inventory.equipment_updated", "inventory_asset", a.id, { condition: d.condition, locationId: d.locationId });
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_assets_tag_uq")) throw invalid({ tag: "inventory.error.tagUsed" });
    throw e;
  }
}

const closeAssignment = (tx: Queryable, ctx: WorkspaceCtx, id: string, condition: Condition | null, note: string | null) =>
  // A return can't be earlier than the assignment, even if the institution's date moved.
  tx.query("update inventory_asset_assignments set returned_on=greatest(assigned_on, $2::date), return_condition=$3, return_note=$4, returned_by=$5 where id=$1", [id, ctx.today, condition, note, ctx.user.id]);

/**
 * In service, in repair, lost or retired. Equipment someone holds must be taken back first, except
 * when they lost it: that ends the assignment and needs a note.
 */
export async function setAssetStatus(ctx: WorkspaceCtx, assetId: string, input: unknown): Promise<void> {
  assertStaff(ctx);
  const d = parse(z.object({ status: z.enum(ASSET_STATUSES, "v.required"), note: optText(300) }), input);
  await ctxTx(ctx, async (tx) => {
    const a = await lockAsset(tx, ctx, assetId);
    if (a.status === d.status) return;
    if (a.assignment) {
      if (d.status !== "lost") throw conflict("inventory.error.takeBackFirst");
      if (!d.note) throw invalid({ note: "inventory.error.lostNote" });
      await closeAssignment(tx, ctx, a.assignment.id, null, d.note);
    }
    // Back in use: the place it is kept must still be open.
    if (d.status === "in_service" || d.status === "repair") await openLocation(tx, ctx, a.location_id, "status");
    await tx.query("update inventory_assets set status=$2, note=coalesce($3, note), version=version+1 where id=$1", [a.id, d.status, d.note]);
    await audit(tx, ctx.institution.id, "inventory.equipment_status", "inventory_asset", a.id, { from: a.status, to: d.status });
  });
}

/** The person to give equipment to; someone who has left gets a plain answer. */
async function recipient(tx: Queryable, ctx: WorkspaceCtx, personId: string): Promise<ServicePerson> {
  return servicePerson(tx, ctx, P, personId, KINDS).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") throw notFound("inventory.error.personGone");
    throw e;
  });
}

export async function assignAsset(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  assertStaff(ctx);
  const d = parse(z.object({ assetId: uuid, personId: z.string("inventory.error.choosePerson").uuid("inventory.error.choosePerson"), dueOn: optDate, requestKey }), input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const a = await lockAsset(tx, ctx, d.assetId);
      const old = await one<{ id: string; asset_id: string; person_id: string; due_on: string | null }>(tx, "select id, asset_id, person_id, due_on from inventory_asset_assignments where request_key=$1", [d.requestKey]);
      if (old) {
        if (old.asset_id !== a.id || old.person_id !== d.personId || old.due_on !== d.dueOn) throw conflict("inventory.error.requestReused");
        return { id: old.id, replayed: true };
      }
      if (a.status !== "in_service") throw conflict(`inventory.error.assign_${a.status}`);
      if (a.assignment) throw conflict("inventory.error.alreadyAssigned");
      if (d.dueOn && d.dueOn < ctx.today) throw invalid({ dueOn: "inventory.error.duePast" });
      await recipient(tx, ctx, d.personId);
      const r = await one<{ id: string }>(
        tx,
        "insert into inventory_asset_assignments (institution_id, asset_id, person_id, assigned_on, due_on, request_key, assigned_by) values ($1,$2,$3,$4,$5,$6,$7) returning id",
        [ctx.institution.id, a.id, d.personId, ctx.today, d.dueOn, d.requestKey, ctx.user.id],
      );
      return { id: r!.id, replayed: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "inventory_asset_open_uq")) throw conflict("inventory.error.alreadyAssigned");
    if (isUniqueViolation(e, "request_key")) throw conflict("inventory.error.requestReused");
    throw e;
  }
}

/** Take equipment back. Sending the same return again changes nothing. */
export async function takeBackAsset(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  assertStaff(ctx);
  const d = parse(z.object({ assignmentId: uuid, condition: z.enum(CONDITIONS, "v.required"), note: optText(300), toRepair: z.string().optional() }), input);
  return ctxTx(ctx, async (tx) => {
    const s = await one<{ asset_id: string }>(tx, "select asset_id from inventory_asset_assignments where id=$1", [d.assignmentId]);
    if (!s) throw notFound();
    const a = await lockAsset(tx, ctx, s.asset_id);
    const now = (await one<{ returned_on: string | null; return_condition: string | null; return_note: string | null }>(tx, "select returned_on, return_condition, return_note from inventory_asset_assignments where id=$1", [d.assignmentId]))!;
    if (now.returned_on) {
      if (now.return_condition === d.condition && now.return_note === d.note) return { replayed: true };
      throw conflict("inventory.error.alreadyReturned");
    }
    await closeAssignment(tx, ctx, d.assignmentId, d.condition, d.note);
    const status: AssetStatus = d.toRepair ? "repair" : a.status;
    await tx.query("update inventory_assets set condition=$2, status=$3, version=version+1 where id=$1", [a.id, d.condition, status]);
    if (status !== a.status) await audit(tx, ctx.institution.id, "inventory.equipment_status", "inventory_asset", a.id, { from: a.status, to: status });
    return { replayed: false };
  });
}

// ───────────── The employee's own page, and leaving ─────────────

export interface MyEquipmentRow {
  id: string;
  item_name: string;
  tag: string;
  serial_number: string | null;
  assigned_on: string;
  due_on: string | null;
  days_late: number;
}
/** Equipment the signed-in employee holds now. */
export async function myEquipment(ctx: WorkspaceCtx): Promise<MyEquipmentRow[]> {
  assertModule(ctx, "inventory");
  if (!ctx.isEmployee) throw forbidden();
  return ctxTx(ctx, async (tx) =>
    (
      await many<Omit<MyEquipmentRow, "days_late">>(
        tx,
        `select s.id, i.name as item_name, a.tag, a.serial_number, s.assigned_on, s.due_on
           from inventory_asset_assignments s join inventory_assets a on a.id=s.asset_id join inventory_items i on i.id=a.item_id
          where s.person_id=$1 and s.returned_on is null order by s.due_on nulls last, lower(i.name), lower(a.tag)`,
        [ctx.personId],
      )
    ).map((r) => ({ ...r, days_late: r.due_on && r.due_on < ctx.today ? daysBetween(r.due_on, ctx.today) : 0 })),
  );
}

/** For the offboarding page: how many pieces of equipment this employee still holds. A number only. */
export async function equipmentHeldByLeaver(ctx: WorkspaceCtx, personId: string): Promise<number> {
  assertModule(ctx, "inventory");
  assertCan(ctx, "employees.offboard");
  need(personId);
  return ctxTx(ctx, async (tx) => {
    const e = await one<{ n: number }>(
      tx,
      `select (select count(*)::int from inventory_asset_assignments s where s.person_id=ep.person_id and s.returned_on is null) as n
         from employee_profiles ep where ep.person_id=$1 and ($2::uuid[] is null or exists (select 1 from employee_campuses ec where ec.person_id=ep.person_id and ec.campus_id = any($2)))`,
      [personId, campusScope(ctx, "employees.offboard")],
    );
    if (!e) throw notFound();
    return e.n;
  });
}
