// School transport: vehicles, routes with stops, who rides, and the driver's boarding list.
// - Seats are counted per direction for every date from a start date on, under a lock on the route.
// - Locks are always taken in this order: person, routes (by id), vehicle, trip.
// - A boarding list is a copy of who rides on that date, made when the list is opened.
// - Drivers and assistants reach only their own routes, and receive name, class and stop: this file
//   never selects a phone number, an address or an emergency contact.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { addDays, hhmm, isIsoDate } from "@/lib/dates";
import { audit } from "./audit";
import { notifyUsers } from "./messaging-core";
import { findServicePeople, servicePerson, type ServicePerson } from "./service-people";

export const DIRECTIONS = ["to_school", "home"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export type Directions = Direction | "both";
export const PAGE_SIZE = 50;
/** How far ahead a trip can be cancelled. */
export const CANCEL_AHEAD_DAYS = 60;

const uuid = z.string().uuid("v.invalid");
const isUuid = (s: unknown): s is string => z.string().uuid().safeParse(s).success;
const nfc = (s: string) => s.normalize("NFC");
const text = (max: number) => z.string().trim().min(1, "v.required").max(max, "v.invalid").transform(nfc);
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "v.invalid")
    .nullish()
    .transform((v) => (v ? nfc(v) : null));
const date = z.string().refine(isIsoDate, "v.date");
const optDate = z
  .union([z.literal(""), date])
  .nullish()
  .transform((v) => v || null);
const optUuid = z
  .union([z.literal(""), uuid])
  .nullish()
  .transform((v) => v || null);
const optTime = z
  .string()
  .regex(/^(([01]\d|2[0-3]):[0-5]\d(:00)?)?$/, "transport.error.time")
  .nullish()
  .transform((v) => (v ? v.slice(0, 5) : null));
const directions = z.enum(["both", "to_school", "home"], "v.required");
const direction = z.enum(DIRECTIONS, "v.required");
const reasonText = text(300);
const optReason = opt(300);

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

function gate(ctx: WorkspaceCtx) {
  assertModule(ctx, "transport");
  assertCan(ctx, "transport.manage");
}

// ───────────── Shared SQL (constants only, never user input) ─────────────

/** Not cancelled before its first day; a cancelled place holds no seat on any date. */
const live = (r: string) => `${r}.voided_at is null`;
/** Rides on that date. */
const ridesOn = (r: string, d: string) => `(${live(r)} and ${r}.start_date <= ${d} and (${r}.end_date is null or ${r}.end_date >= ${d}))`;
/** Holds a place on that date or later. */
const holdsFrom = (r: string, d: string) => `(${live(r)} and (${r}.end_date is null or ${r}.end_date >= ${d}))`;
const classOn = (person: string, d: string) =>
  `(select string_agg(distinct s.name, ', ') from enrollments e join sections s on s.id=e.section_id where e.person_id=${person} and e.start_date <= ${d} and (e.end_date is null or e.end_date >= ${d}))`;
const currentEmployee = (person: string, d: string) => `exists (select 1 from employee_profiles ep where ep.person_id=${person} and (ep.status='active' or ep.end_date >= ${d}))`;

const like = (q: string | undefined) => (q?.trim() ? `%${q.trim().slice(0, 80).replace(/[\\%_]/g, "\\$&")}%` : null);
const pageNo = (p: number | undefined) => Math.max(1, Math.trunc(p ?? 1) || 1);

// ───────────── Locks and seat counting ─────────────

interface RouteRow {
  id: string;
  campus_id: string;
  name: string;
  vehicle_id: string | null;
  driver_person_id: string | null;
  assistant_person_id: string | null;
  note: string | null;
  version: number;
  archived_at: Date | null;
}
const ROUTE_COLS = "id, campus_id, name, vehicle_id, driver_person_id, assistant_person_id, note, version, archived_at";

/** Lock one person's transport places: one route per person at a time. */
const lockPerson = (tx: Queryable, id: string) => one(tx, "select id from people where id=$1 for no key update", [id]);

/** Lock routes in a fixed order. Every id must exist in the caller's campuses. */
async function lockRoutes(tx: Queryable, ctx: WorkspaceCtx, ids: string[]): Promise<Map<string, RouteRow>> {
  const wanted = [...new Set(ids)];
  if (!wanted.every(isUuid)) throw notFound();
  const rows = await many<RouteRow>(tx, `select ${ROUTE_COLS} from transport_routes where id = any($1::uuid[]) order by id for update`, [wanted]);
  const map = new Map(rows.map((r) => [r.id, r]));
  for (const id of wanted) {
    const r = map.get(id);
    if (!r || !inCampusScope(ctx, "transport.manage", r.campus_id)) throw notFound();
  }
  return map;
}

/** The busiest date in a period (no end = every later date) for one direction. */
async function peakUse(tx: Queryable, routeId: string, dir: Direction, from: string, to: string | null = null): Promise<{ on: string; used: number }> {
  return (await one<{ on: string; used: number }>(
    tx,
    `with r as (select id, start_date, end_date from transport_riders x
                 where x.route_id=$1 and x.directions in ('both',$2) and ${holdsFrom("x", "$3::date")} and ($4::date is null or x.start_date <= $4)),
          pts as (select $3::date as d union select start_date from r where start_date > $3::date)
     select pts.d as on, count(r.id)::int as used from pts left join r on r.start_date <= pts.d and (r.end_date is null or r.end_date >= pts.d)
      group by pts.d order by used desc, pts.d limit 1`,
    [routeId, dir, from, to],
  ))!;
}

/** Refuse a seat count below what is already promised on this route, today or later. */
async function assertSeatsFor(tx: Queryable, ctx: WorkspaceCtx, route: { id: string; name: string }, seats: number) {
  for (const dir of DIRECTIONS) {
    const p = await peakUse(tx, route.id, dir, ctx.today);
    if (p.used > seats) throw conflict("transport.error.seatsBelowUse", { route: route.name, used: p.used, seats, date: p.on });
  }
}

// ───────────── Vehicles ─────────────

export interface VehicleRow {
  id: string;
  name: string;
  plate: string | null;
  seats: number;
  archived: boolean;
  routes: string[];
  /** Also used on a campus the caller can't manage, so they can't change it. */
  elsewhere: boolean;
}

export async function listVehicles(ctx: WorkspaceCtx, f: { archived?: boolean } = {}): Promise<VehicleRow[]> {
  gate(ctx);
  const scope = campusScope(ctx, "transport.manage");
  return ctxTx(ctx, (tx) =>
    many<VehicleRow>(
      tx,
      `select v.id, v.name, v.plate, v.seats, v.archived_at is not null as archived,
              coalesce((select array_agg(r.name order by r.name) from transport_routes r where r.vehicle_id=v.id and r.archived_at is null and ($1::uuid[] is null or r.campus_id = any($1))), '{}') as routes,
              exists (select 1 from transport_routes r where r.vehicle_id=v.id and r.archived_at is null and $1::uuid[] is not null and not r.campus_id = any($1)) as elsewhere
         from transport_vehicles v where (v.archived_at is not null) = $2 order by lower(v.name), v.id`,
      [scope, f.archived ?? false],
    ),
  );
}

const seatsField = z.coerce.number("transport.error.seatsRange").int("transport.error.seatsRange").min(1, "transport.error.seatsRange").max(200, "transport.error.seatsRange");
const vehicleSchema = z.object({ id: optUuid, name: text(80), plate: opt(20), seats: seatsField });

/** Lock a vehicle and every live route using it, routes first. */
async function lockVehicle(tx: Queryable, ctx: WorkspaceCtx, id: string) {
  if (!isUuid(id)) throw notFound();
  const sql = "select id, name, campus_id from transport_routes where vehicle_id=$1 and archived_at is null order by id";
  const routes = await many<{ id: string; name: string; campus_id: string }>(tx, `${sql} for update`, [id]);
  const v = await one<{ id: string; name: string; plate: string | null; seats: number; archived_at: Date | null }>(tx, "select id, name, plate, seats, archived_at from transport_vehicles where id=$1 for update", [id]);
  if (!v) throw notFound();
  // A route may have taken this vehicle between the two locks.
  const now = await many<{ id: string }>(tx, sql, [id]);
  if (now.map((r) => r.id).join() !== routes.map((r) => r.id).join()) throw conflict("transport.error.changed");
  if (routes.some((r) => !inCampusScope(ctx, "transport.manage", r.campus_id))) throw conflict("transport.error.vehicleElsewhere");
  return { ...v, routes };
}

/** Vehicle names have no unique index, so changes to them wait for each other. */
const lockVehicleNames = (tx: Queryable, ctx: WorkspaceCtx) => tx.query("select pg_advisory_xact_lock(hashtext($1))", [`transport-vehicles-${ctx.institution.id}`]);

export async function saveVehicle(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  gate(ctx);
  const d = parse(vehicleSchema, input);
  return ctxTx(ctx, async (tx) => {
    const cur = d.id ? await lockVehicle(tx, ctx, d.id) : null;
    await lockVehicleNames(tx, ctx);
    const same = await one<{ id: string; plate: string | null; seats: number }>(
      tx,
      "select id, plate, seats from transport_vehicles where lower(name)=lower($1) and archived_at is null and ($2::uuid is null or id <> $2)",
      [d.name, d.id],
    );
    if (same) {
      // A repeated "add" after a lost answer finds its own first result.
      if (!cur && same.plate === d.plate && same.seats === d.seats) return { id: same.id, replayed: true };
      throw invalid({ name: "transport.error.vehicleName" });
    }
    if (!cur) {
      const v = (await one<{ id: string }>(tx, "insert into transport_vehicles (institution_id, name, plate, seats) values ($1,$2,$3,$4) returning id", [ctx.institution.id, d.name, d.plate, d.seats]))!;
      await audit(tx, ctx.institution.id, "transport.vehicle_added", "transport_vehicle", v.id, { seats: d.seats });
      return { id: v.id, replayed: false };
    }
    if (cur.archived_at) throw conflict("transport.error.vehicleArchived");
    if (d.seats < cur.seats) for (const r of cur.routes) await assertSeatsFor(tx, ctx, r, d.seats);
    await tx.query("update transport_vehicles set name=$2, plate=$3, seats=$4 where id=$1", [cur.id, d.name, d.plate, d.seats]);
    if (d.seats !== cur.seats) await audit(tx, ctx.institution.id, "transport.vehicle_seats", "transport_vehicle", cur.id, { from: cur.seats, to: d.seats });
    return { id: cur.id, replayed: false };
  });
}

export async function setVehicleArchived(ctx: WorkspaceCtx, id: string, archived: boolean): Promise<void> {
  gate(ctx);
  await ctxTx(ctx, async (tx) => {
    const v = await lockVehicle(tx, ctx, id);
    if (!!v.archived_at === archived) return;
    if (archived && v.routes.length) throw conflict("transport.error.vehicleInUse", { n: v.routes.length });
    if (!archived) {
      await lockVehicleNames(tx, ctx);
      if (await one(tx, "select 1 from transport_vehicles where lower(name)=lower($1) and archived_at is null", [v.name])) throw conflict("transport.error.vehicleName");
    }
    await tx.query("update transport_vehicles set archived_at=case when $2::boolean then now() end where id=$1", [id, archived]);
    await audit(tx, ctx.institution.id, archived ? "transport.vehicle_archived" : "transport.vehicle_restored", "transport_vehicle", id, {});
  });
}

// ───────────── Stops: order and times ─────────────

export interface StopRow {
  id: string;
  name: string;
  sort: number;
  pickup_time: string | null;
  dropoff_time: string | null;
}

/**
 * Stops in driving order. The list is the order on the way to school. On the way home the drop-off
 * times decide: same order, reverse order, or by time when they follow neither.
 */
export function drivingOrder<S extends { sort: number; dropoff_time: string | null }>(stops: S[], dir: Direction): S[] {
  const list = [...stops].sort((a, b) => a.sort - b.sort);
  if (dir === "to_school") return list;
  const times = list.flatMap((s) => (s.dropoff_time ? [s.dropoff_time] : []));
  const runs = (ok: (a: string, b: string) => boolean) => times.every((x, i) => i === 0 || ok(times[i - 1], x));
  if (times.length < 2 || runs((a, b) => a <= b)) return list;
  if (runs((a, b) => a >= b)) return list.reverse();
  return list.sort((a, b) => (a.dropoff_time ?? "99").localeCompare(b.dropoff_time ?? "99") || a.sort - b.sort);
}

const time = (t: string | null) => hhmm(t) || null;

async function stopsOf(tx: Queryable, routeId: string): Promise<StopRow[]> {
  const rows = await many<StopRow>(tx, "select id, name, sort, pickup_time, dropoff_time from transport_stops where route_id=$1 and archived_at is null order by sort, id", [routeId]);
  return rows.map((s) => ({ ...s, pickup_time: time(s.pickup_time), dropoff_time: time(s.dropoff_time) }));
}

// ───────────── Two routes at the same time ─────────────

export interface RouteClash {
  kind: "vehicle" | "staff";
  /** The vehicle, driver or assistant. */
  who: string;
  /** The other route; null when it belongs to a campus the caller can't manage. */
  route: string | null;
  start: string;
  end: string;
}

/** Warnings only: a vehicle, driver or assistant with two routes whose stop times overlap. */
async function clashesOf(tx: Queryable, ctx: WorkspaceCtx): Promise<Map<string, RouteClash[]>> {
  const rows = await many<{
    id: string;
    name: string;
    campus_id: string;
    vehicle_id: string | null;
    vehicle: string | null;
    staff: { id: string; name: string }[];
    p1: string | null;
    p2: string | null;
    d1: string | null;
    d2: string | null;
  }>(
    tx,
    `select r.id, r.name, r.campus_id, r.vehicle_id, v.name as vehicle,
            coalesce((select json_agg(json_build_object('id', p.id, 'name', p.display_name)) from people p where p.id in (r.driver_person_id, r.assistant_person_id)), '[]') as staff,
            min(s.pickup_time) as p1, max(s.pickup_time) as p2, min(s.dropoff_time) as d1, max(s.dropoff_time) as d2
       from transport_routes r left join transport_vehicles v on v.id=r.vehicle_id left join transport_stops s on s.route_id=r.id and s.archived_at is null
      where r.archived_at is null group by r.id, v.name order by lower(r.name), r.id`,
  );
  const windows = (r: (typeof rows)[number]) =>
    [
      [r.p1, r.p2],
      [r.d1, r.d2],
    ].flatMap(([a, b]) => (a && b ? [{ a, b }] : []));
  const out = new Map<string, RouteClash[]>();
  for (const r of rows)
    for (const o of rows) {
      if (r.id === o.id) continue;
      const shared = [
        ...(r.vehicle_id && r.vehicle_id === o.vehicle_id ? [{ kind: "vehicle" as const, who: r.vehicle! }] : []),
        ...r.staff.filter((p) => o.staff.some((q) => q.id === p.id)).map((p) => ({ kind: "staff" as const, who: p.name })),
      ];
      if (!shared.length) continue;
      const route = inCampusScope(ctx, "transport.manage", o.campus_id) ? o.name : null;
      for (const x of windows(r))
        for (const y of windows(o)) {
          if (x.a > y.b || y.a > x.b) continue;
          out.set(r.id, [...(out.get(r.id) ?? []), ...shared.map((s) => ({ ...s, route, start: hhmm(y.a), end: hhmm(y.b) }))]);
        }
    }
  return out;
}

// ───────────── Routes ─────────────

export interface RouteListRow {
  id: string;
  name: string;
  campus_id: string;
  campus_name: string;
  archived: boolean;
  vehicle: string | null;
  plate: string | null;
  seats: number | null;
  driver: string | null;
  assistant: string | null;
  stops: number;
  /** People riding today, per direction. */
  to_school: number;
  home: number;
  clashes: RouteClash[];
}

export async function listRoutes(ctx: WorkspaceCtx, f: { q?: string; campusId?: string; archived?: boolean; page?: number } = {}): Promise<{ rows: RouteListRow[]; total: number; page: number }> {
  gate(ctx);
  const scope = campusScope(ctx, "transport.manage");
  const page = pageNo(f.page);
  return ctxTx(ctx, async (tx) => {
    const riding = (dir: Direction) => `(select count(*)::int from transport_riders x where x.route_id=r.id and x.directions in ('both','${dir}') and ${ridesOn("x", "$1::date")})`;
    const rows = await many<Omit<RouteListRow, "clashes"> & { total: number }>(
      tx,
      `select r.id, r.name, r.campus_id, c.name as campus_name, r.archived_at is not null as archived, v.name as vehicle, v.plate, v.seats, d.display_name as driver, a.display_name as assistant,
              (select count(*)::int from transport_stops s where s.route_id=r.id and s.archived_at is null) as stops, ${riding("to_school")} as to_school, ${riding("home")} as home,
              count(*) over()::int as total
         from transport_routes r join campuses c on c.id=r.campus_id left join transport_vehicles v on v.id=r.vehicle_id
         left join people d on d.id=r.driver_person_id left join people a on a.id=r.assistant_person_id
        where ($2::uuid[] is null or r.campus_id = any($2)) and ($3::uuid is null or r.campus_id=$3) and (r.archived_at is not null)=$4
          and ($5::text is null or r.name ilike $5 or v.name ilike $5 or v.plate ilike $5 or d.display_name ilike $5 or a.display_name ilike $5)
        order by lower(r.name), r.id limit ${PAGE_SIZE} offset $6`,
      [ctx.today, scope, isUuid(f.campusId) ? f.campusId : null, f.archived ?? false, like(f.q), (page - 1) * PAGE_SIZE],
    );
    const clashes = await clashesOf(tx, ctx);
    return { rows: rows.map(({ total: _total, ...r }) => ({ ...r, clashes: clashes.get(r.id) ?? [] })), total: rows[0]?.total ?? 0, page };
  });
}

export interface StaffOption {
  person_id: string;
  display_name: string;
  local_name: string | null;
  number: string;
  detail: string | null;
  /** No longer employed: the route needs someone else. */
  left: boolean;
}

export interface RouteDetail extends Omit<RouteRow, "archived_at"> {
  archived: boolean;
  campus_name: string;
  vehicle: { id: string; name: string; plate: string | null; seats: number } | null;
  driver: StaffOption | null;
  assistant: StaffOption | null;
  stops: (StopRow & { riders: number })[];
  /** Busiest date from today on, per direction. */
  peak: Record<Direction, { on: string; used: number }>;
  /** Current and upcoming places. */
  riders: RiderRow[];
  clashes: RouteClash[];
}

export async function getRoute(ctx: WorkspaceCtx, id: string): Promise<RouteDetail> {
  gate(ctx);
  if (!isUuid(id)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const r = await one<RouteRow>(tx, `select ${ROUTE_COLS} from transport_routes where id=$1`, [id]);
    if (!r || !inCampusScope(ctx, "transport.manage", r.campus_id)) throw notFound();
    const campus = await one<{ name: string }>(tx, "select name from campuses where id=$1", [r.campus_id]);
    const vehicle = r.vehicle_id ? await one<NonNullable<RouteDetail["vehicle"]>>(tx, "select id, name, plate, seats from transport_vehicles where id=$1", [r.vehicle_id]) : null;
    const staff = await many<StaffOption>(
      tx,
      `select p.id as person_id, p.display_name, p.local_name, ep.employee_number as number, ep.job_title as detail, not ${currentEmployee("p.id", "$2::date")} as left
         from people p join employee_profiles ep on ep.person_id=p.id where p.id = any($1::uuid[])`,
      [[r.driver_person_id, r.assistant_person_id].filter(Boolean), ctx.today],
    );
    const riders = await riderRows(tx, ctx, `r.route_id=$2 and ${holdsFrom("r", "$1::date")}`, [id], "lower(p.display_name), r.id");
    const { archived_at, ...rest } = r;
    return {
      ...rest,
      archived: !!archived_at,
      campus_name: campus!.name,
      vehicle,
      driver: staff.find((s) => s.person_id === r.driver_person_id) ?? null,
      assistant: staff.find((s) => s.person_id === r.assistant_person_id) ?? null,
      stops: (await stopsOf(tx, id)).map((s) => ({ ...s, riders: riders.filter((x) => x.stop_id === s.id).length })),
      peak: { to_school: await peakUse(tx, id, "to_school", ctx.today), home: await peakUse(tx, id, "home", ctx.today) },
      riders,
      clashes: (await clashesOf(tx, ctx)).get(id) ?? [],
    };
  });
}

const stopSchema = z.object({ id: optUuid, name: text(120), pickup: optTime, dropoff: optTime });
const routeSchema = z
  .object({
    id: optUuid,
    version: z.coerce.number().int().optional(),
    name: text(120),
    campusId: z.string().uuid("v.required"),
    vehicleId: optUuid,
    driverPersonId: optUuid,
    assistantPersonId: optUuid,
    note: opt(500),
    /** In driving order on the way to school. The form sends JSON. */
    stops: z.preprocess((v) => {
      if (typeof v !== "string") return v;
      try {
        return JSON.parse(v);
      } catch {
        return null;
      }
    }, z.array(stopSchema, "transport.error.stopsNeeded").min(1, "transport.error.stopsNeeded").max(60, "transport.error.stopsMany")),
  })
  .superRefine((d, c) => {
    if (d.driverPersonId && d.driverPersonId === d.assistantPersonId) c.addIssue({ code: "custom", path: ["assistantPersonId"], message: "transport.error.sameStaff" });
    let last = "";
    d.stops.forEach((s, i) => {
      if (s.pickup && s.pickup < last) c.addIssue({ code: "custom", path: ["stops", i, "pickup"], message: "transport.error.pickupOrder" });
      if (s.pickup) last = s.pickup;
    });
  });
type RouteInput = z.output<typeof routeSchema>;

const sameRoute = (r: RouteRow, stops: StopRow[], d: RouteInput) =>
  r.name === d.name &&
  r.campus_id === d.campusId &&
  r.vehicle_id === d.vehicleId &&
  r.driver_person_id === d.driverPersonId &&
  r.assistant_person_id === d.assistantPersonId &&
  r.note === d.note &&
  JSON.stringify(stops.map((s) => [s.name, s.pickup_time, s.dropoff_time])) === JSON.stringify(d.stops.map((s) => [s.name, s.pickup, s.dropoff]));

export interface SavedRoute {
  id: string;
  clashes: RouteClash[];
  replayed: boolean;
}

/** Add or change a route with its stops. Overlapping times come back as warnings and don't block. */
export async function saveRoute(ctx: WorkspaceCtx, input: unknown): Promise<SavedRoute> {
  gate(ctx);
  const d = parse(routeSchema, input);
  if (!inCampusScope(ctx, "transport.manage", d.campusId)) throw invalid({ campusId: "v.invalid" });
  try {
    return await ctxTx(ctx, (tx) => writeRoute(tx, ctx, d));
  } catch (e) {
    if (!isUniqueViolation(e, "transport_routes_name_uq")) throw e;
    // A repeated "add" after a lost answer finds its own first result.
    const mine = d.id
      ? null
      : await ctxTx(ctx, async (tx) => {
          const r = await one<RouteRow>(tx, `select ${ROUTE_COLS} from transport_routes where campus_id=$1 and lower(name)=lower($2) and archived_at is null and created_by=$3`, [d.campusId, d.name, ctx.user.id]);
          return r && sameRoute(r, await stopsOf(tx, r.id), d) ? saved(tx, ctx, r.id, true) : null;
        });
    if (mine) return mine;
    throw invalid({ name: "transport.error.routeName" });
  }
}

const saved = async (tx: Queryable, ctx: WorkspaceCtx, id: string, replayed: boolean): Promise<SavedRoute> => ({ id, clashes: (await clashesOf(tx, ctx)).get(id) ?? [], replayed });

async function writeRoute(tx: Queryable, ctx: WorkspaceCtx, d: RouteInput): Promise<SavedRoute> {
  const cur = d.id ? (await lockRoutes(tx, ctx, [d.id])).get(d.id)! : null;
  const before = cur ? await stopsOf(tx, cur.id) : [];
  if (cur) {
    if (cur.version !== d.version) {
      if (cur.version === (d.version ?? 0) + 1 && sameRoute(cur, before, d)) return saved(tx, ctx, cur.id, true);
      throw conflict("transport.error.changed");
    }
    if (cur.archived_at) throw conflict("transport.error.routeArchived");
  }
  if (!(await one(tx, "select 1 from campuses where id=$1 and (archived_at is null or id=$2)", [d.campusId, cur?.campus_id ?? null]))) throw invalid({ campusId: "v.invalid" });

  // Vehicle: its seats must cover everyone who already has a place.
  if (d.vehicleId) {
    const v = await one<{ seats: number; archived_at: Date | null }>(tx, "select seats, archived_at from transport_vehicles where id=$1 for share", [d.vehicleId]);
    if (!v || v.archived_at) throw invalid({ vehicleId: "transport.error.vehicleGone" });
    if (cur && d.vehicleId !== cur.vehicle_id) await assertSeatsFor(tx, ctx, cur, v.seats);
  } else if (cur?.vehicle_id) {
    const n = Math.max((await peakUse(tx, cur.id, "to_school", ctx.today)).used, (await peakUse(tx, cur.id, "home", ctx.today)).used);
    if (n) throw conflict("transport.error.vehicleNeeded", { n });
  }

  const staff = [
    ["driverPersonId", d.driverPersonId, cur?.driver_person_id],
    ["assistantPersonId", d.assistantPersonId, cur?.assistant_person_id],
  ] as const;
  for (const [field, id, was] of staff) {
    if (!id) continue;
    // Someone already on the route may belong to another campus, but must still work here.
    if (id === was) {
      if (!(await one(tx, `select 1 where ${currentEmployee("$1::uuid", "$2::date")}`, [id, ctx.today]))) throw invalid({ [field]: "transport.error.staffLeft" });
      continue;
    }
    await servicePerson(tx, ctx, "transport.manage", id, ["employee"]).catch((e) => {
      throw e instanceof AppError && e.code === "not_found" ? invalid({ [field]: "transport.error.staffUnknown" }) : e;
    });
  }

  const values = [d.campusId, d.name, d.vehicleId, d.driverPersonId, d.assistantPersonId, d.note];
  let id = cur?.id;
  if (!id) {
    id = (await one<{ id: string }>(
      tx,
      "insert into transport_routes (campus_id, name, vehicle_id, driver_person_id, assistant_person_id, note, institution_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
      [...values, ctx.institution.id, ctx.user.id],
    ))!.id;
  } else await tx.query("update transport_routes set campus_id=$1, name=$2, vehicle_id=$3, driver_person_id=$4, assistant_person_id=$5, note=$6, version=version+1 where id=$7", [...values, id]);

  // Stops: one that people use can't be removed.
  const kept = d.stops.flatMap((s) => (s.id ? [s.id] : []));
  if (new Set(kept).size !== kept.length || kept.some((k) => !before.some((b) => b.id === k))) throw conflict("transport.error.changed");
  for (const s of before.filter((b) => !kept.includes(b.id))) {
    const n = (await one<{ n: number }>(tx, `select count(*)::int as n from transport_riders x where x.stop_id=$1 and ${holdsFrom("x", "$2::date")}`, [s.id, ctx.today]))!.n;
    if (n) throw conflict("transport.error.stopInUse", { stop: s.name, n });
    await tx.query("update transport_stops set archived_at=now() where id=$1", [s.id]);
  }
  const changed: Record<Direction, string[]> = { to_school: [], home: [] };
  for (const [i, s] of d.stops.entries()) {
    const old = before.find((b) => b.id === s.id);
    if (!old) {
      await tx.query("insert into transport_stops (institution_id, route_id, name, sort, pickup_time, dropoff_time) values ($1,$2,$3,$4,$5,$6)", [ctx.institution.id, id, s.name, i, s.pickup, s.dropoff]);
      continue;
    }
    if (old.name !== s.name || old.pickup_time !== s.pickup) changed.to_school.push(old.id);
    if (old.name !== s.name || old.dropoff_time !== s.dropoff) changed.home.push(old.id);
    await tx.query("update transport_stops set name=$2, sort=$3, pickup_time=$4, dropoff_time=$5 where id=$1", [old.id, s.name, i, s.pickup, s.dropoff]);
  }
  if (changed.to_school.length || changed.home.length) {
    const people = await many<{ person_id: string }>(
      tx,
      `select distinct x.person_id from transport_riders x where x.route_id=$1 and ${holdsFrom("x", "$2::date")}
          and ((x.stop_id = any($3::uuid[]) and x.directions in ('both','to_school')) or (x.stop_id = any($4::uuid[]) and x.directions in ('both','home')))`,
      [id, ctx.today, changed.to_school, changed.home],
    );
    await notify(tx, ctx, people.map((p) => p.person_id), "stops", { route: d.name }, `transport-stops-${id}-v${cur!.version + 1}`);
  }
  await audit(tx, ctx.institution.id, cur ? "transport.route_changed" : "transport.route_added", "transport_route", id, {
    stops: d.stops.length,
    vehicleId: d.vehicleId,
    driverPersonId: d.driverPersonId,
    assistantPersonId: d.assistantPersonId,
  });
  return saved(tx, ctx, id, false);
}

/** Archive a route nobody rides any more, or bring it back. */
export async function setRouteArchived(ctx: WorkspaceCtx, id: string, archived: boolean): Promise<void> {
  gate(ctx);
  try {
    await ctxTx(ctx, async (tx) => {
      const r = (await lockRoutes(tx, ctx, [id])).get(id)!;
      if (!!r.archived_at === archived) return;
      if (archived) {
        const n = (await one<{ n: number }>(tx, `select count(distinct x.person_id)::int as n from transport_riders x where x.route_id=$1 and ${holdsFrom("x", "$2::date")}`, [id, ctx.today]))!.n;
        if (n) throw conflict("transport.error.routeInUse", { n });
        if (await one(tx, "select 1 from transport_trips where route_id=$1 and status='open'", [id])) throw conflict("transport.error.routeOpenTrip");
      } else if (r.vehicle_id) {
        const v = await one<{ archived_at: Date | null }>(tx, "select archived_at from transport_vehicles where id=$1 for share", [r.vehicle_id]);
        if (v?.archived_at) throw conflict("transport.error.restoreVehicleFirst");
      }
      await tx.query("update transport_routes set archived_at=case when $2::boolean then now() end, version=version+1 where id=$1", [id, archived]);
      await audit(tx, ctx.institution.id, archived ? "transport.route_archived" : "transport.route_restored", "transport_route", id, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "transport_routes_name_uq")) throw conflict("transport.error.routeName");
    throw e;
  }
}

// ───────────── Notices ─────────────

/**
 * Accounts of these learners and of the guardians who may see their schedule. Same rules as the
 * access context: verified, not revoked or expired, schedule allowed, adult learners authorised.
 */
async function noticeUsers(tx: Queryable, ctx: WorkspaceCtx, personIds: string[]): Promise<string[]> {
  if (!personIds.length) return [];
  const rows = await many<{ user_id: string }>(
    tx,
    `with usable as (
       select gl.guardian_person_id from guardian_links gl join people p on p.id=gl.student_person_id
        where gl.student_person_id = any($1::uuid[]) and gl.revoked_at is null and gl.verified_at is not null and gl.can_view_schedule
          and (gl.expires_at is null or gl.expires_at > now())
          and (p.birth_date is null or p.birth_date > ($2::date - interval '18 years') or gl.student_authorized_at is not null))
     select distinct m.user_id from memberships m join role_grants g on g.membership_id=m.id and g.revoked_at is null
      where m.status='active' and (
        (g.role='student' and m.person_id = any($1::uuid[]) and exists (select 1 from student_profiles sp where sp.person_id=m.person_id and sp.status='active'))
        or (g.role='guardian' and m.person_id in (select guardian_person_id from usable)))`,
    [personIds, ctx.today],
  );
  return rows.map((r) => r.user_id);
}

/** Notices name the route and the date, never a person. */
async function notify(tx: Queryable, ctx: WorkspaceCtx, personIds: string[], template: string, params: Record<string, string>, dedupeKey: string) {
  await notifyUsers(tx, ctx, { userIds: await noticeUsers(tx, ctx, personIds), template: `transport.notice.${template}`, params, linkPath: "/transport/mine", dedupeKey });
}

// ───────────── Riders ─────────────

export type RiderState = "current" | "upcoming" | "ended" | "cancelled";
export interface RiderRow {
  id: string;
  person_id: string;
  display_name: string;
  local_name: string | null;
  number: string | null;
  class_name: string | null;
  route_id: string;
  route_name: string;
  route_archived: boolean;
  stop_id: string;
  stop_name: string;
  pickup_time: string | null;
  dropoff_time: string | null;
  directions: Directions;
  start_date: string;
  end_date: string | null;
  end_reason: string | null;
  state: RiderState;
  /** The student record is no longer active, but the place is still held. */
  inactive: boolean;
}

/** `where` and `order` come from this module only, never from input; $1 is always today. */
async function riderRows(tx: Queryable, ctx: WorkspaceCtx, where: string, params: unknown[], order: string, limit = "") {
  const rows = await many<RiderRow & { total: number }>(
    tx,
    `select r.id, r.person_id, p.display_name, p.local_name, sp.student_number as number, ${classOn("r.person_id", "$1::date")} as class_name,
            r.route_id, ro.name as route_name, ro.archived_at is not null as route_archived, r.stop_id, s.name as stop_name, s.pickup_time, s.dropoff_time,
            r.directions, r.start_date, r.end_date, r.end_reason,
            case when not ${live("r")} then 'cancelled' when r.end_date < $1::date then 'ended' when r.start_date > $1::date then 'upcoming' else 'current' end as state,
            (coalesce(sp.status, '') <> 'active' and ${holdsFrom("r", "$1::date")}) as inactive, count(*) over()::int as total
       from transport_riders r join people p on p.id=r.person_id left join student_profiles sp on sp.person_id=r.person_id
       join transport_routes ro on ro.id=r.route_id join transport_stops s on s.id=r.stop_id
      where ${where} order by ${order} ${limit}`,
    [ctx.today, ...params],
  );
  return rows.map((r) => ({
    ...r,
    pickup_time: time(r.pickup_time),
    dropoff_time: time(r.dropoff_time),
  }));
}

export async function listRiders(ctx: WorkspaceCtx, f: { q?: string; routeId?: string; state?: RiderState; page?: number } = {}): Promise<{ rows: RiderRow[]; total: number; page: number }> {
  gate(ctx);
  const page = pageNo(f.page);
  const state =
    f.state === "ended" || f.state === "cancelled"
      ? `(not ${live("r")} or r.end_date < $1::date)`
      : f.state === "upcoming"
        ? `(${live("r")} and r.start_date > $1::date)`
        : f.state === "current"
          ? ridesOn("r", "$1::date")
          : holdsFrom("r", "$1::date");
  return ctxTx(ctx, async (tx) => {
    const rows = await riderRows(
      tx,
      ctx,
      `($2::uuid[] is null or ro.campus_id = any($2)) and ($3::uuid is null or r.route_id=$3) and ${state}
         and ($4::text is null or p.display_name ilike $4 or p.local_name ilike $4 or p.latin_name ilike $4 or sp.student_number ilike $4)`,
      [campusScope(ctx, "transport.manage"), isUuid(f.routeId) ? f.routeId : null, like(f.q), (page - 1) * PAGE_SIZE],
      "lower(p.display_name), r.start_date desc, r.id",
      `limit ${PAGE_SIZE} offset $5`,
    );
    return { rows, total: rows[0]?.total ?? 0, page };
  });
}

export async function getRider(ctx: WorkspaceCtx, id: string): Promise<{ rider: RiderRow; history: RiderRow[] }> {
  gate(ctx);
  if (!isUuid(id)) throw notFound();
  const scope = campusScope(ctx, "transport.manage");
  return ctxTx(ctx, async (tx) => {
    const [rider] = await riderRows(tx, ctx, "r.id=$2 and ($3::uuid[] is null or ro.campus_id = any($3))", [id, scope], "r.id");
    if (!rider) throw notFound();
    const history = await riderRows(tx, ctx, "r.person_id=$2 and r.id<>$3 and ($4::uuid[] is null or ro.campus_id = any($4))", [rider.person_id, id, scope], "r.start_date desc, r.created_at desc", "limit 20");
    return { rider, history };
  });
}

export async function findRiders(ctx: WorkspaceCtx, q: string): Promise<ServicePerson[]> {
  gate(ctx);
  return findServicePeople(ctx, "transport.manage", q, ["learner"]);
}
export async function findRouteStaff(ctx: WorkspaceCtx, q: string): Promise<ServicePerson[]> {
  gate(ctx);
  return findServicePeople(ctx, "transport.manage", q, ["employee"]);
}

export interface PlaceOption {
  id: string;
  name: string;
  campus_name: string;
  seats: number | null;
  /** Seats free on every date from today on. */
  free: Record<Direction, number>;
  stops: StopRow[];
}

/** Routes and stops to choose from, with the seats left. */
export async function placeOptions(ctx: WorkspaceCtx): Promise<PlaceOption[]> {
  gate(ctx);
  return ctxTx(ctx, async (tx) => {
    const routes = await many<{ id: string; name: string; campus_name: string; seats: number | null }>(
      tx,
      `select r.id, r.name, c.name as campus_name, v.seats from transport_routes r join campuses c on c.id=r.campus_id left join transport_vehicles v on v.id=r.vehicle_id
        where r.archived_at is null and ($1::uuid[] is null or r.campus_id = any($1)) order by lower(r.name), r.id`,
      [campusScope(ctx, "transport.manage")],
    );
    const out: PlaceOption[] = [];
    for (const r of routes) {
      const left = async (dir: Direction) => Math.max(0, (r.seats ?? 0) - (await peakUse(tx, r.id, dir, ctx.today)).used);
      out.push({ ...r, free: { to_school: await left("to_school"), home: await left("home") }, stops: await stopsOf(tx, r.id) });
    }
    return out;
  });
}

const placeFields = { routeId: z.string().uuid("v.required"), stopId: z.string().uuid("v.required"), directions, startDate: date, endDate: optDate };
const dateOrder = (d: { startDate: string; endDate: string | null }, c: z.RefinementCtx) => {
  if (d.endDate && d.endDate < d.startDate) c.addIssue({ code: "custom", path: ["endDate"], message: "v.dateOrder" });
};
const assignSchema = z.object({ personId: z.string().uuid("v.required"), ...placeFields }).superRefine(dateOrder);
const moveSchema = z.object({ riderId: uuid, reason: optReason, ...placeFields }).superRefine(dateOrder);
interface Place {
  routeId: string;
  stopId: string;
  directions: Directions;
  startDate: string;
  endDate: string | null;
}

/** The same place already on file: this is a repeated request, not a second place. */
const samePlace = (tx: Queryable, personId: string, d: Place, except: string | null = null) =>
  one<{ id: string }>(
    tx,
    `select x.id from transport_riders x where x.person_id=$1 and x.route_id=$2 and x.stop_id=$3 and x.directions=$4 and x.start_date=$5 and x.end_date is not distinct from $6::date
        and ${live("x")} and ($7::uuid is null or x.id <> $7)`,
    [personId, d.routeId, d.stopId, d.directions, d.startDate, d.endDate, except],
  );

/** Insert a place. The caller holds the locks on the person and the route. */
async function insertPlace(tx: Queryable, ctx: WorkspaceCtx, personId: string, route: RouteRow, d: Place): Promise<string> {
  if (route.archived_at) throw conflict("transport.error.routeArchived");
  if (!(await one(tx, "select 1 from transport_stops where id=$1 and route_id=$2 and archived_at is null", [d.stopId, route.id]))) throw invalid({ stopId: "transport.error.stopUnknown" });
  const clash = await one<{ start_date: string; end_date: string | null }>(
    tx,
    `select x.start_date, x.end_date from transport_riders x where x.person_id=$1 and ${holdsFrom("x", "$2::date")} and ($3::date is null or x.start_date <= $3) order by x.start_date limit 1`,
    [personId, d.startDate, d.endDate],
  );
  if (clash) throw conflict(clash.end_date ? "transport.error.overlapUntil" : "transport.error.overlap", { from: clash.start_date, to: clash.end_date });
  const v = route.vehicle_id ? await one<{ seats: number }>(tx, "select seats from transport_vehicles where id=$1 for share", [route.vehicle_id]) : null;
  if (!v) throw conflict("transport.error.noVehicle");
  for (const dir of d.directions === "both" ? DIRECTIONS : [d.directions]) {
    const p = await peakUse(tx, route.id, dir, d.startDate, d.endDate);
    if (p.used >= v.seats) throw conflict(`transport.error.full_${dir}`, { route: route.name, used: p.used, seats: v.seats, date: p.on });
  }
  return (await one<{ id: string }>(
    tx,
    "insert into transport_riders (institution_id, person_id, route_id, stop_id, directions, start_date, end_date, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
    [ctx.institution.id, personId, route.id, d.stopId, d.directions, d.startDate, d.endDate, ctx.user.id],
  ))!.id;
}

/** Give a learner a place on a route and stop. Repeating the same request returns the first place. */
export async function assignRider(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  gate(ctx);
  const d = parse(assignSchema, input);
  return ctxTx(ctx, async (tx) => {
    await lockPerson(tx, d.personId);
    const p = await servicePerson(tx, ctx, "transport.manage", d.personId, ["learner"]);
    const route = (await lockRoutes(tx, ctx, [d.routeId])).get(d.routeId)!;
    const again = await samePlace(tx, p.person_id, d);
    if (again) return { id: again.id, replayed: true };
    if (d.startDate < ctx.today) throw invalid({ startDate: "transport.error.startPast" });
    const id = await insertPlace(tx, ctx, p.person_id, route, d);
    await audit(tx, ctx.institution.id, "transport.rider_assigned", "person", p.person_id, { riderId: id, routeId: route.id, directions: d.directions, startDate: d.startDate, endDate: d.endDate });
    await notify(tx, ctx, [p.person_id], "assigned", { route: route.name, date: d.startDate }, `transport-place-${id}`);
    return { id, replayed: false };
  });
}

interface LockedRider {
  id: string;
  person_id: string;
  route_id: string;
  stop_id: string;
  directions: Directions;
  start_date: string;
  end_date: string | null;
  end_reason: string | null;
  void: boolean;
}

/** Lock person, routes and place, in that order. Person and route of a place never change. */
async function lockRider(tx: Queryable, ctx: WorkspaceCtx, riderId: string, alsoRoute?: string): Promise<{ rider: LockedRider; routes: Map<string, RouteRow> }> {
  const head = await one<{ person_id: string; route_id: string }>(tx, "select person_id, route_id from transport_riders where id=$1", [riderId]);
  if (!head) throw notFound();
  await lockPerson(tx, head.person_id);
  const routes = await lockRoutes(tx, ctx, alsoRoute ? [head.route_id, alsoRoute] : [head.route_id]);
  const rider = await one<LockedRider>(
    tx,
    `select r.id, r.person_id, r.route_id, r.stop_id, r.directions, r.start_date, r.end_date, r.end_reason, not ${live("r")} as void from transport_riders r where r.id=$1 for update`,
    [riderId],
  );
  return { rider: rider!, routes };
}

const closePlace = (tx: Queryable, ctx: WorkspaceCtx, id: string, lastDay: string, reason: string | null) =>
  tx.query("update transport_riders set end_date=$2, end_reason=$3, ended_by=$4 where id=$1", [id, lastDay, reason, ctx.user.id]);
const voidPlace = (tx: Queryable, ctx: WorkspaceCtx, r: LockedRider, reason: string | null) =>
  tx.query("update transport_riders set end_date=start_date, end_reason=$2, ended_by=$3, voided_at=now() where id=$1", [r.id, reason, ctx.user.id]);

/** End a place; the seat is free from the next day. An end that is already set can only come earlier. */
export async function endRider(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gate(ctx);
  const d = parse(z.object({ riderId: uuid, lastDay: date, reason: optReason }), input);
  return ctxTx(ctx, async (tx) => {
    const { rider: r, routes } = await lockRider(tx, ctx, d.riderId);
    if (r.void) throw conflict("transport.error.placeCancelled");
    if (r.end_date === d.lastDay && r.end_reason === d.reason) return { replayed: true };
    if (r.end_date && r.end_date < ctx.today) throw conflict("transport.error.placeEnded");
    if (d.lastDay < r.start_date) throw invalid({ lastDay: "transport.error.lastDayBeforeStart" });
    if (r.end_date && d.lastDay > r.end_date) throw invalid({ lastDay: "transport.error.cantExtend" });
    await closePlace(tx, ctx, r.id, d.lastDay, d.reason);
    await audit(tx, ctx.institution.id, "transport.rider_ended", "person", r.person_id, { riderId: r.id, routeId: r.route_id, lastDay: d.lastDay });
    await notify(tx, ctx, [r.person_id], "ended", { route: routes.get(r.route_id)!.name, date: d.lastDay }, `transport-ended-${r.id}-${d.lastDay}`);
    return { replayed: false };
  });
}

/** Cancel a place that hasn't started, or that started today by mistake. */
export async function cancelRider(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gate(ctx);
  const d = parse(z.object({ riderId: uuid, reason: optReason }), input);
  return ctxTx(ctx, async (tx) => {
    const { rider: r, routes } = await lockRider(tx, ctx, d.riderId);
    if (r.void) return { replayed: true };
    if (r.start_date < ctx.today) throw conflict("transport.error.alreadyStarted");
    await voidPlace(tx, ctx, r, d.reason);
    await audit(tx, ctx.institution.id, "transport.rider_cancelled", "person", r.person_id, { riderId: r.id, routeId: r.route_id });
    await notify(tx, ctx, [r.person_id], "placeCancelled", { route: routes.get(r.route_id)!.name, date: r.start_date }, `transport-void-${r.id}`);
    return { replayed: false };
  });
}

/** Move to another route, stop or direction: the old place ends the day before the new one starts. */
export async function moveRider(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  gate(ctx);
  const d = parse(moveSchema, input);
  return ctxTx(ctx, async (tx) => {
    const { rider: r, routes } = await lockRider(tx, ctx, d.riderId, d.routeId);
    const route = routes.get(d.routeId)!;
    if (r.void || (r.end_date && r.end_date < d.startDate)) {
      const again = await samePlace(tx, r.person_id, d, r.id);
      if (again) return { id: again.id, replayed: true };
      throw conflict(r.void ? "transport.error.placeCancelled" : "transport.error.placeEnded");
    }
    if (d.startDate < ctx.today) throw invalid({ startDate: "transport.error.startPast" });
    const learner = await one<{ status: string }>(tx, "select status from student_profiles where person_id=$1", [r.person_id]);
    if (learner?.status !== "active") throw conflict("transport.error.inactive");
    if (r.route_id === d.routeId && r.stop_id === d.stopId && r.directions === d.directions && r.end_date === d.endDate) throw conflict("transport.error.samePlace");
    if (d.startDate <= r.start_date) await voidPlace(tx, ctx, r, d.reason);
    else await closePlace(tx, ctx, r.id, addDays(d.startDate, -1), d.reason);
    const id = await insertPlace(tx, ctx, r.person_id, route, d);
    await audit(tx, ctx.institution.id, "transport.rider_moved", "person", r.person_id, { fromRiderId: r.id, riderId: id, fromRouteId: r.route_id, routeId: route.id, startDate: d.startDate });
    await notify(tx, ctx, [r.person_id], "moved", { route: route.name, date: d.startDate }, `transport-place-${id}`);
    return { id, replayed: false };
  });
}

// ───────────── Needs attention ─────────────

export interface OpenTrip {
  route_id: string;
  route_name: string;
  direction: Direction;
  trip_date: string;
}
export interface TransportAttention {
  riders: RiderRow[];
  staff: { route_id: string; route_name: string; role: "driver" | "assistant"; name: string }[];
  incomplete: { route_id: string; route_name: string; missing: "vehicle" | "driver" }[];
  openTrips: OpenTrip[];
}

/** Things a person must decide. Nothing here is changed automatically. */
export async function transportAttention(ctx: WorkspaceCtx): Promise<TransportAttention> {
  gate(ctx);
  const scope = campusScope(ctx, "transport.manage");
  return ctxTx(ctx, async (tx) => ({
    riders: await riderRows(tx, ctx, `coalesce(sp.status, '') <> 'active' and ${holdsFrom("r", "$1::date")} and ($2::uuid[] is null or ro.campus_id = any($2))`, [scope], "lower(p.display_name), r.id"),
    staff: await many<TransportAttention["staff"][number]>(
      tx,
      `select r.id as route_id, r.name as route_name, x.role, p.display_name as name from transport_routes r
         cross join lateral (values ('driver', r.driver_person_id), ('assistant', r.assistant_person_id)) x(role, person_id) join people p on p.id=x.person_id
        where r.archived_at is null and ($2::uuid[] is null or r.campus_id = any($2)) and not ${currentEmployee("x.person_id", "$1::date")} order by lower(r.name), x.role desc`,
      [ctx.today, scope],
    ),
    incomplete: await many<TransportAttention["incomplete"][number]>(
      tx,
      `select r.id as route_id, r.name as route_name, x.missing from transport_routes r cross join lateral (values ('vehicle', r.vehicle_id), ('driver', r.driver_person_id)) x(missing, id)
        where r.archived_at is null and x.id is null and ($1::uuid[] is null or r.campus_id = any($1)) order by lower(r.name), x.missing desc`,
      [scope],
    ),
    openTrips: await unfinishedTrips(tx, ctx),
  }));
}

// ───────────── Trips: access ─────────────

type TripAccess = "manage" | "staff";
type RouteDuty = Pick<RouteRow, "campus_id" | "driver_person_id" | "assistant_person_id" | "archived_at">;

/** Managers by campus, drivers and assistants by their own live route. Everyone else: "not found". */
function tripAccess(ctx: WorkspaceCtx, r: RouteDuty | null): TripAccess {
  if (r && inCampusScope(ctx, "transport.manage", r.campus_id)) return "manage";
  if (r && ctx.isRouteStaff && !r.archived_at && [r.driver_person_id, r.assistant_person_id].includes(ctx.personId)) return "staff";
  throw notFound();
}

/** The same rule in SQL for route `r`; $2 = managed campuses (null = all), $3 = manager, $4 = own person id. */
const TRIP_SCOPE = "(($3::boolean and ($2::uuid[] is null or r.campus_id = any($2))) or (r.archived_at is null and $4::uuid in (r.driver_person_id, r.assistant_person_id)))";
const tripScope = (ctx: WorkspaceCtx) => {
  const manager = can(ctx, "transport.manage");
  return [manager ? campusScope(ctx, "transport.manage") : null, manager, ctx.isRouteStaff ? ctx.personId : null];
};

export const canSeeTrips = (ctx: WorkspaceCtx) => can(ctx, "transport.manage") || ctx.isRouteStaff;

function gateTrips(ctx: WorkspaceCtx) {
  assertModule(ctx, "transport");
  if (!canSeeTrips(ctx)) throw forbidden();
}

const unfinishedTrips = (tx: Queryable, ctx: WorkspaceCtx) =>
  many<OpenTrip>(
    tx,
    `select r.id as route_id, r.name as route_name, t.direction, t.trip_date from transport_trips t join transport_routes r on r.id=t.route_id
      where t.status='open' and t.trip_date < $1::date and ${TRIP_SCOPE} order by t.trip_date desc, lower(r.name), t.direction desc limit 50`,
    [ctx.today, ...tripScope(ctx)],
  );

// ───────────── Trips: lists ─────────────

/** not_started: nobody opened the boarding list yet. */
export type TripStatus = "not_started" | "open" | "completed" | "cancelled";
export interface TripListRow {
  route_id: string;
  route_name: string;
  campus_name: string;
  vehicle: string | null;
  plate: string | null;
  driver: string | null;
  direction: Direction;
  first_time: string | null;
  status: TripStatus;
  cancel_reason: string | null;
  /** People on the opened list, or with a place that day. */
  riders: number;
  unmarked: number;
  on_board: number;
}

/** An open trip without a list yet (a cancellation that was taken back) still has to be started. */
const tripStatus = (status: TripStatus | null, listed: number, expected: number): TripStatus => (!status || (status === "open" && !listed && expected > 0) ? "not_started" : status);

/** One day's trips. Drivers get today and their own routes only. */
export async function listTrips(ctx: WorkspaceCtx, f: { date?: string } = {}): Promise<{ date: string; rows: TripListRow[]; unfinished: OpenTrip[] }> {
  gateTrips(ctx);
  const day = can(ctx, "transport.manage") && isIsoDate(f.date) ? f.date : ctx.today;
  return ctxTx(ctx, async (tx) => {
    const rows = await many<Omit<TripListRow, "status" | "riders"> & { status: TripStatus | null; expected: number; listed: number }>(
      tx,
      `select r.id as route_id, r.name as route_name, c.name as campus_name, v.name as vehicle, v.plate, d.display_name as driver, x.dir as direction,
              (select min(case when x.dir='to_school' then s.pickup_time else s.dropoff_time end) from transport_stops s where s.route_id=r.id and s.archived_at is null) as first_time,
              t.status, t.cancel_reason, e.n as expected, l.listed, l.unmarked, l.on_board
         from transport_routes r join campuses c on c.id=r.campus_id cross join (values ('to_school'),('home')) x(dir)
         left join transport_vehicles v on v.id=r.vehicle_id left join people d on d.id=r.driver_person_id
         left join transport_trips t on t.route_id=r.id and t.trip_date=$1::date and t.direction=x.dir
         cross join lateral (select count(*)::int as n from transport_riders y where y.route_id=r.id and y.directions in ('both', x.dir) and ${ridesOn("y", "$1::date")}) e
         cross join lateral (select count(*)::int as listed, count(*) filter (where tr.status is null)::int as unmarked, count(*) filter (where tr.status='boarded' and tr.alighted_at is null)::int as on_board
                               from transport_trip_riders tr where tr.trip_id=t.id) l
        where ${TRIP_SCOPE} and (t.id is not null or (r.archived_at is null and e.n > 0))
        order by first_time nulls last, lower(r.name), r.id, x.dir desc`,
      [day, ...tripScope(ctx)],
    );
    return {
      date: day,
      rows: rows.map(({ expected, listed, status, ...r }) => ({
        ...r,
        first_time: time(r.first_time),
        status: tripStatus(status, listed, expected),
        riders: listed || (status === "completed" ? 0 : expected),
      })),
      unfinished: await unfinishedTrips(tx, ctx),
    };
  });
}

// ───────────── Trips: one boarding list ─────────────

/** unmarked is its own state; it never means absent. */
export const MARKS = ["unmarked", "boarded", "not_boarded", "off"] as const;
export type Mark = (typeof MARKS)[number];
const markOf = (r: { status: string | null; alighted_at: Date | null }): Mark => (r.alighted_at ? "off" : ((r.status as Mark | null) ?? "unmarked"));

export interface TripRider {
  person_id: string;
  display_name: string;
  local_name: string | null;
  class_name: string | null;
  mark: Mark;
  marked_at: Date | null;
  alighted_at: Date | null;
}
export interface TripView {
  route_id: string;
  route_name: string;
  vehicle: string | null;
  plate: string | null;
  direction: Direction;
  date: string;
  access: TripAccess;
  id: string | null;
  version: number;
  status: TripStatus;
  cancel_reason: string | null;
  completed_at: Date | null;
  /** People with a place that day, for a list that isn't open yet. */
  expected: number;
  stops: { id: string; name: string; time: string | null; riders: TripRider[] }[];
  can_open: boolean;
  can_cancel: boolean;
}

const routeForTrip = (tx: Queryable, id: string, lock = false) => one<RouteRow>(tx, `select ${ROUTE_COLS} from transport_routes where id=$1${lock ? " for update" : ""}`, [id]);

/** One route in one direction on one day: the list grouped by stop, in driving order. */
export async function getTrip(ctx: WorkspaceCtx, routeId: string, dir: string, day?: string): Promise<TripView> {
  gateTrips(ctx);
  const when = isIsoDate(day) ? day : ctx.today;
  const d = DIRECTIONS.find((x) => x === dir);
  if (!isUuid(routeId) || !d) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const r = await routeForTrip(tx, routeId);
    const access = tripAccess(ctx, r);
    const v = r!.vehicle_id ? await one<{ name: string; plate: string | null }>(tx, "select name, plate from transport_vehicles where id=$1", [r!.vehicle_id]) : null;
    const t = await one<{ id: string; version: number; status: TripStatus; cancel_reason: string | null; completed_at: Date | null }>(
      tx,
      "select id, version, status, cancel_reason, completed_at from transport_trips where route_id=$1 and trip_date=$2 and direction=$3",
      [routeId, when, d],
    );
    // A driver works on today's list, and on an earlier one only until it is completed.
    if (access === "staff" && when !== ctx.today && !(t?.status === "open" && when < ctx.today)) throw notFound();
    const riders = t
      ? await many<Omit<TripRider, "mark"> & { stop_id: string; status: string | null }>(
          tx,
          `select tr.person_id, p.display_name, p.local_name, ${classOn("tr.person_id", "$2::date")} as class_name, tr.stop_id, tr.status, tr.marked_at, tr.alighted_at
             from transport_trip_riders tr join people p on p.id=tr.person_id where tr.trip_id=$1 order by lower(p.display_name), p.id`,
          [t.id, when],
        )
      : [];
    const expected = (await one<{ n: number }>(tx, `select count(*)::int as n from transport_riders x where x.route_id=$1 and x.directions in ('both',$2) and ${ridesOn("x", "$3::date")}`, [routeId, d, when]))!.n;
    const stops = await many<StopRow>(tx, "select id, name, sort, pickup_time, dropoff_time from transport_stops where route_id=$1 and (archived_at is null or id = any($2::uuid[]))", [routeId, riders.map((x) => x.stop_id)]);
    const status = tripStatus(t?.status ?? null, riders.length, expected);
    return {
      route_id: routeId,
      route_name: r!.name,
      vehicle: v?.name ?? null,
      plate: v?.plate ?? null,
      direction: d,
      date: when,
      access,
      id: t?.id ?? null,
      version: t?.version ?? 0,
      status,
      cancel_reason: t?.cancel_reason ?? null,
      completed_at: t?.completed_at ?? null,
      expected,
      stops: drivingOrder(stops, d)
        .map((s) => ({
          id: s.id,
          name: s.name,
          time: time(d === "to_school" ? s.pickup_time : s.dropoff_time),
          riders: riders.filter((x) => x.stop_id === s.id).map(({ stop_id: _stop, status: _status, ...x }) => ({ ...x, mark: markOf({ status: _status, alighted_at: x.alighted_at }) })),
        }))
        .filter((s) => s.riders.length),
      can_open: when === ctx.today && status === "not_started" && !r!.archived_at,
      can_cancel: (status === "not_started" || status === "open") && when >= ctx.today && !r!.archived_at,
    };
  });
}

/** Open today's boarding list. Two people opening it together get the same list. */
export async function openTrip(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  gateTrips(ctx);
  const d = parse(z.object({ routeId: uuid, direction }), input);
  return ctxTx(ctx, async (tx) => {
    const r = await routeForTrip(tx, d.routeId, true);
    tripAccess(ctx, r);
    if (r!.archived_at) throw conflict("transport.error.routeArchived");
    await tx.query(
      "insert into transport_trips (institution_id, route_id, trip_date, direction, opened_by) values ($1,$2,$3,$4,$5) on conflict (institution_id, route_id, trip_date, direction) do nothing",
      [ctx.institution.id, d.routeId, ctx.today, d.direction, ctx.user.id],
    );
    const t = (await one<{ id: string; status: TripStatus }>(tx, "select id, status from transport_trips where route_id=$1 and trip_date=$2 and direction=$3 for update", [d.routeId, ctx.today, d.direction]))!;
    if (t.status === "cancelled") throw conflict("transport.trip.error.cancelled");
    // The list is written once; later changes to places don't touch it.
    if (t.status === "open" && !(await one(tx, "select 1 from transport_trip_riders where trip_id=$1 limit 1", [t.id])))
      await tx.query(
        `insert into transport_trip_riders (institution_id, trip_id, person_id, stop_id)
         select $1, $2, x.person_id, x.stop_id from transport_riders x where x.route_id=$3 and x.directions in ('both',$4) and ${ridesOn("x", "$5::date")}`,
        [ctx.institution.id, t.id, d.routeId, d.direction, ctx.today],
      );
    return { id: t.id };
  });
}

interface LockedTrip extends RouteDuty {
  id: string;
  route_id: string;
  route_name: string;
  trip_date: string;
  direction: Direction;
  status: TripStatus;
  version: number;
}

async function lockTrip(tx: Queryable, ctx: WorkspaceCtx, id: string): Promise<{ trip: LockedTrip; access: TripAccess }> {
  const trip = await one<LockedTrip>(
    tx,
    `select t.id, t.route_id, r.name as route_name, t.trip_date, t.direction, t.status, t.version, r.campus_id, r.driver_person_id, r.assistant_person_id, r.archived_at
       from transport_trips t join transport_routes r on r.id=t.route_id where t.id=$1 for update of t`,
    [id],
  );
  const access = tripAccess(ctx, trip);
  return { trip: trip!, access };
}

const assertOpen = (t: LockedTrip) => {
  if (t.status !== "open") throw conflict(t.status === "cancelled" ? "transport.trip.error.cancelled" : "transport.trip.error.completed");
};
const bump = async (tx: Queryable, id: string) => (await one<{ version: number }>(tx, "update transport_trips set version=version+1 where id=$1 returning version", [id]))!.version;

export interface MarkResult {
  mark: Mark;
  version: number;
  markedAt: string | null;
  alightedAt: string | null;
}

/**
 * Mark one rider. `seen` is the mark the person was looking at: two people marking different riders
 * never disturb each other, and two different marks for the same rider are reported, not overwritten.
 */
export async function markRider(ctx: WorkspaceCtx, input: unknown): Promise<MarkResult> {
  gateTrips(ctx);
  const d = parse(z.object({ tripId: uuid, personId: uuid, to: z.enum(MARKS), seen: z.enum(MARKS) }), input);
  return ctxTx(ctx, async (tx) => {
    const { trip } = await lockTrip(tx, ctx, d.tripId);
    assertOpen(trip);
    type R = { status: string | null; marked_at: Date | null; alighted_at: Date | null };
    const cur = await one<R>(tx, "select status, marked_at, alighted_at from transport_trip_riders where trip_id=$1 and person_id=$2", [trip.id, d.personId]);
    if (!cur) throw notFound();
    const iso = (x: Date | null) => (x ? new Date(x).toISOString() : null);
    const out = (r: R, version: number): MarkResult => ({ mark: markOf(r), version, markedAt: iso(r.marked_at), alightedAt: iso(r.alighted_at) });
    const now = markOf(cur);
    if (now === d.to) return out(cur, trip.version);
    if (now !== d.seen) throw conflict("transport.trip.error.markedByOther");
    if (d.to === "off" && now !== "boarded") throw conflict("transport.trip.error.boardFirst");
    const status = d.to === "unmarked" ? null : d.to === "off" ? "boarded" : d.to;
    const next = await one<R>(
      tx,
      `update transport_trip_riders set status=$3::text, alighted_at=case when $4::boolean then now() end, marked_by=$5,
              marked_at=case when $3::text is null then null when status is not distinct from $3::text then marked_at else now() end
        where trip_id=$1 and person_id=$2 returning status, marked_at, alighted_at`,
      [trip.id, d.personId, status, d.to === "off", ctx.user.id],
    );
    return out(next!, await bump(tx, trip.id));
  });
}

const tripVersion = z.object({ tripId: uuid, version: z.coerce.number().int() });

/** Everyone on board got off (arrival at school). Refused when the list changed since it was read. */
export async function markAllOff(ctx: WorkspaceCtx, input: unknown): Promise<{ n: number }> {
  gateTrips(ctx);
  const d = parse(tripVersion, input);
  return ctxTx(ctx, async (tx) => {
    const { trip } = await lockTrip(tx, ctx, d.tripId);
    assertOpen(trip);
    const on = (await one<{ n: number }>(tx, "select count(*)::int as n from transport_trip_riders where trip_id=$1 and status='boarded' and alighted_at is null", [trip.id]))!.n;
    if (!on) return { n: 0 };
    if (trip.version !== d.version) throw conflict("transport.trip.error.changed");
    await tx.query("update transport_trip_riders set alighted_at=now(), marked_by=$2 where trip_id=$1 and status='boarded' and alighted_at is null", [trip.id, ctx.user.id]);
    await bump(tx, trip.id);
    return { n: on };
  });
}

/** Finish a trip once everyone is marked and nobody is still on board. */
export async function completeTrip(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gateTrips(ctx);
  const d = parse(tripVersion, input);
  return ctxTx(ctx, async (tx) => {
    const { trip } = await lockTrip(tx, ctx, d.tripId);
    if (trip.status === "completed") return { replayed: true };
    assertOpen(trip);
    const c = (await one<{ unmarked: number; on_board: number }>(
      tx,
      "select count(*) filter (where status is null)::int as unmarked, count(*) filter (where status='boarded' and alighted_at is null)::int as on_board from transport_trip_riders where trip_id=$1",
      [trip.id],
    ))!;
    const data = { unmarked: c.unmarked, onBoard: c.on_board };
    if (c.unmarked && c.on_board) throw conflict("transport.trip.error.unmarkedAndOnBoard", data);
    if (c.unmarked) throw conflict("transport.trip.error.unmarked", data);
    if (c.on_board) throw conflict("transport.trip.error.onBoard", data);
    if (trip.version !== d.version) throw conflict("transport.trip.error.changed");
    await tx.query("update transport_trips set status='completed', completed_by=$2, completed_at=now(), version=version+1 where id=$1", [trip.id, ctx.user.id]);
    await audit(tx, ctx.institution.id, "transport.trip_completed", "transport_trip", trip.id, { routeId: trip.route_id, date: trip.trip_date, direction: trip.direction });
    return { replayed: false };
  });
}

const cancelSchema = z.object({ routeId: uuid, direction, date, version: z.coerce.number().int().nullish(), reason: reasonText });

/** Cancel today's trip, or (managers) one in the coming weeks. Riders and their guardians are told. */
export async function cancelTrip(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gateTrips(ctx);
  const d = parse(cancelSchema, input);
  return ctxTx(ctx, async (tx) => {
    const r = await routeForTrip(tx, d.routeId, true);
    const access = tripAccess(ctx, r);
    if (d.date < ctx.today || d.date > addDays(ctx.today, access === "manage" ? CANCEL_AHEAD_DAYS : 0))
      throw invalid({ date: access === "manage" ? "transport.trip.error.cancelRange" : "transport.trip.error.cancelToday" });
    if (r!.archived_at) throw conflict("transport.error.routeArchived");
    const t = await one<{ id: string; status: TripStatus; version: number }>(tx, "select id, status, version from transport_trips where route_id=$1 and trip_date=$2 and direction=$3 for update", [d.routeId, d.date, d.direction]);
    if (t?.status === "cancelled") return { replayed: true };
    if (t?.status === "completed") throw conflict("transport.trip.error.completed");
    const listed = t
      ? await many<{ person_id: string; on_board: boolean }>(tx, "select person_id, (status is not distinct from 'boarded' and alighted_at is null) as on_board from transport_trip_riders where trip_id=$1", [t.id])
      : [];
    const onBoard = listed.filter((x) => x.on_board).length;
    if (onBoard) throw conflict("transport.trip.error.onBoard", { onBoard });
    // Cancelled from a form that doesn't show the list: ask the person to look at it first.
    if (t && listed.length && t.version !== d.version) throw conflict(d.version == null ? "transport.trip.error.listOpen" : "transport.trip.error.changed");
    const people = listed.length
      ? listed
      : await many<{ person_id: string }>(tx, `select x.person_id from transport_riders x where x.route_id=$1 and x.directions in ('both',$2) and ${ridesOn("x", "$3::date")}`, [d.routeId, d.direction, d.date]);
    const now = (
      t
        ? await one<{ id: string; version: number }>(tx, "update transport_trips set status='cancelled', cancel_reason=$2, version=version+1 where id=$1 returning id, version", [t.id, d.reason])
        : await one<{ id: string; version: number }>(
            tx,
            "insert into transport_trips (institution_id, route_id, trip_date, direction, status, cancel_reason, opened_by) values ($1,$2,$3,$4,'cancelled',$5,$6) returning id, version",
            [ctx.institution.id, d.routeId, d.date, d.direction, d.reason, ctx.user.id],
          )
    )!;
    await audit(tx, ctx.institution.id, "transport.trip_cancelled", "transport_trip", now.id, { routeId: d.routeId, date: d.date, direction: d.direction });
    await notify(tx, ctx, people.map((p) => p.person_id), `cancelled_${d.direction}`, { route: r!.name, date: d.date }, `transport-trip-${now.id}-v${now.version}`);
    return { replayed: false };
  });
}

/** Open a completed or cancelled trip again. Managers only; the reason is kept in the audit log. */
export async function reopenTrip(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gateTrips(ctx);
  const d = parse(tripVersion.extend({ reason: reasonText }), input);
  return ctxTx(ctx, async (tx) => {
    const { trip, access } = await lockTrip(tx, ctx, d.tripId);
    if (access !== "manage") throw forbidden("transport.trip.error.reopenManager");
    if (trip.status === "open" && trip.version === d.version + 1) return { replayed: true };
    if (trip.version !== d.version || trip.status === "open") throw conflict("transport.trip.error.changed");
    if (trip.archived_at) throw conflict("transport.error.routeArchived");
    await tx.query("update transport_trips set status='open', cancel_reason=null, completed_by=null, completed_at=null, version=version+1 where id=$1", [trip.id]);
    await audit(tx, ctx.institution.id, "transport.trip_reopened", "transport_trip", trip.id, { from: trip.status, routeId: trip.route_id, date: trip.trip_date, direction: trip.direction, reason: d.reason });
    if (trip.status === "cancelled" && trip.trip_date >= ctx.today) {
      const people = await many<{ person_id: string }>(
        tx,
        `select person_id from transport_trip_riders where trip_id=$1
         union select x.person_id from transport_riders x where not exists (select 1 from transport_trip_riders where trip_id=$1) and x.route_id=$2 and x.directions in ('both',$3) and ${ridesOn("x", "$4::date")}`,
        [trip.id, trip.route_id, trip.direction, trip.trip_date],
      );
      await notify(tx, ctx, people.map((p) => p.person_id), `restored_${trip.direction}`, { route: trip.route_name, date: trip.trip_date }, `transport-trip-${trip.id}-v${trip.version + 1}`);
    }
    return { replayed: false };
  });
}

// ───────────── My transport (learners and guardians) ─────────────

export interface MyPlace {
  id: string;
  route_id: string;
  route_name: string;
  stop_name: string;
  pickup_time: string | null;
  dropoff_time: string | null;
  directions: Directions;
  start_date: string;
  end_date: string | null;
  vehicle: string | null;
  plate: string | null;
}
export interface MyTrip {
  direction: Direction;
  route_name: string;
  /** not_started: the list isn't open. not_listed: it was opened before this place was added. */
  state: Mark | "not_started" | "not_listed" | "cancelled";
  at: Date | null;
  cancel_reason: string | null;
}
export interface MyTransport {
  person_id: string;
  display_name: string;
  self: boolean;
  current: MyPlace | null;
  upcoming: MyPlace[];
  today: MyTrip[];
  /** Cancelled trips after today on this learner's route. */
  cancelled: { trip_date: string; direction: Direction; route_name: string; cancel_reason: string | null }[];
}

export const canSeeOwnTransport = (ctx: WorkspaceCtx) => ctx.isStudent || ctx.guardianOf.some((g) => g.canViewSchedule);

/** The caller's own place, and that of each linked learner whose schedule they may see. */
export async function myTransport(ctx: WorkspaceCtx): Promise<MyTransport[]> {
  assertModule(ctx, "transport");
  if (!canSeeOwnTransport(ctx)) throw forbidden();
  const ids = [...new Set([...(ctx.isStudent ? [ctx.personId] : []), ...ctx.guardianOf.filter((g) => g.canViewSchedule).map((g) => g.studentPersonId)])];
  return ctxTx(ctx, async (tx) => {
    const people = await many<{ person_id: string; display_name: string }>(tx, "select id as person_id, display_name from people where id = any($1::uuid[]) order by lower(display_name), id", [ids]);
    const out: MyTransport[] = [];
    for (const p of people) out.push({ ...p, self: ctx.isStudent && p.person_id === ctx.personId, ...(await learnerTransport(tx, ctx.today, p.person_id)) });
    return out.sort((a, b) => Number(b.self) - Number(a.self));
  });
}

async function learnerTransport(tx: Queryable, today: string, personId: string): Promise<Pick<MyTransport, "current" | "upcoming" | "today" | "cancelled">> {
  const places = (
    await many<MyPlace>(
      tx,
      `select r.id, r.route_id, ro.name as route_name, s.name as stop_name, s.pickup_time, s.dropoff_time, r.directions, r.start_date, r.end_date, v.name as vehicle, v.plate
         from transport_riders r join transport_routes ro on ro.id=r.route_id join transport_stops s on s.id=r.stop_id left join transport_vehicles v on v.id=ro.vehicle_id
        where r.person_id=$1 and ${holdsFrom("r", "$2::date")} order by r.start_date`,
      [personId, today],
    )
  ).map((x) => ({ ...x, pickup_time: time(x.pickup_time), dropoff_time: time(x.dropoff_time) }));
  const current = places.find((x) => x.start_date <= today) ?? null;
  // On an opened list the learner's own line counts, even if their place has changed since.
  const trips = await many<{ direction: Direction; route_name: string; trip_status: TripStatus; cancel_reason: string | null; listed: boolean; has_list: boolean; status: string | null; marked_at: Date | null; alighted_at: Date | null }>(
    tx,
    `select t.direction, r.name as route_name, t.status as trip_status, t.cancel_reason, tr.id is not null as listed,
            exists (select 1 from transport_trip_riders z where z.trip_id=t.id) as has_list, tr.status, tr.marked_at, tr.alighted_at
       from transport_trips t join transport_routes r on r.id=t.route_id left join transport_trip_riders tr on tr.trip_id=t.id and tr.person_id=$1
      where t.trip_date=$2 and (tr.id is not null or t.route_id=$3) order by (tr.id is not null) desc, t.created_at desc`,
    [personId, today, current?.route_id ?? null],
  );
  const now: MyTrip[] = [];
  for (const dir of DIRECTIONS) {
    const rides = !!current && (current.directions === "both" || current.directions === dir);
    const t = trips.find((x) => x.direction === dir && (x.listed || (rides && !x.has_list)));
    if (t?.trip_status === "cancelled") now.push({ direction: dir, route_name: t.route_name, state: "cancelled", at: null, cancel_reason: t.cancel_reason });
    else if (t?.listed) now.push({ direction: dir, route_name: t.route_name, state: markOf(t), at: t.alighted_at ?? t.marked_at, cancel_reason: null });
    else if (rides) now.push({ direction: dir, route_name: current.route_name, state: trips.some((x) => x.direction === dir && x.has_list) ? "not_listed" : "not_started", at: null, cancel_reason: null });
  }
  const cancelled = await many<MyTransport["cancelled"][number]>(
    tx,
    `select t.trip_date, t.direction, r.name as route_name, t.cancel_reason from transport_trips t join transport_routes r on r.id=t.route_id
      where t.status='cancelled' and t.trip_date > $2
        and exists (select 1 from transport_riders x where x.person_id=$1 and x.route_id=t.route_id and x.directions in ('both', t.direction) and ${ridesOn("x", "t.trip_date")})
      order by t.trip_date, t.direction desc limit 20`,
    [personId, today],
  );
  return { current, upcoming: places.filter((x) => x !== current), today: now, cancelled };
}
