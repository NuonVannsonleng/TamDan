// Dormitories: buildings, rooms with beds, and who stays where.
// - Beds are enforced for every date of a stay, under a lock on the room.
// - Locks are always taken in this order: person, rooms (by id), stay.
// - A stay without an end date takes a bed from its start on. Someone still checked in after their
//   planned end keeps the bed on every later date until they check out or the end date is changed.
// - After check-out the bed is free from the check-out date on, so a move never needs two beds on
//   one day for the same person.
// - TamDan applies no placement rule and asks for no personal field. The institution's own rules are
//   shown as written.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, campusScope, ctxTx, inCampusScope, type WorkspaceCtx } from "../access/context";
import { addDays, isIsoDate } from "@/lib/dates";
import { audit } from "./audit";
import { findServicePeople, servicePerson, type ServicePerson } from "./service-people";

export const PAGE_SIZE = 50;
/** Someone who already lives here can be entered with a start date this far back. */
export const START_BACK_DAYS = 366;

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
const version = z.coerce.number().int();
const requestKey = z.string().trim().min(8).max(120);

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

function gate(ctx: WorkspaceCtx) {
  assertModule(ctx, "dormitories");
  assertCan(ctx, "dormitory.manage");
}
const scopeOf = (ctx: WorkspaceCtx) => campusScope(ctx, "dormitory.manage");
const like = (q: string | undefined) => (q?.trim() ? `%${q.trim().slice(0, 80).replace(/[\\%_]/g, "\\$&")}%` : null);
const pageNo = (p: number | undefined) => Math.max(1, Math.trunc(p ?? 1) || 1);

// ───────────── Shared SQL (constants only, never user input) ─────────────

export type StayStatus = "reserved" | "checked_in" | "checked_out" | "cancelled";

/** First and last date (inclusive, null = no end) on which stay `s` takes a bed; `today` is a placeholder. */
const FROM = "least(s.start_date, s.checked_in_on)";
const until = (today: string) =>
  `case s.status when 'checked_out' then s.checked_out_on - 1 when 'checked_in' then case when s.end_date < ${today} then null else s.end_date end else s.end_date end`;
/** Stays that take a bed at some point from `from` on. */
const bedsTaken = (today: string) => `select s.id, s.room_id, s.person_id, s.status, s.checked_in_on, ${FROM} as d1, ${until(today)} as d2 from dormitory_stays s where s.status <> 'cancelled'`;
const overstayed = (s: string, today: string) => `(${s}.status='checked_in' and ${s}.end_date is not null and ${s}.end_date < ${today})`;
const classOn = (person: string, d: string) =>
  `(select string_agg(distinct se.name, ', ') from enrollments e join sections se on se.id=e.section_id where e.person_id=${person} and e.start_date <= ${d} and (e.end_date is null or e.end_date >= ${d}))`;

export interface Peak {
  room_id: string;
  on: string;
  used: number;
}

/** The busiest date per room in a period (no end = every later date), without one stay if given. */
async function peaks(tx: Queryable, ctx: WorkspaceCtx, roomIds: string[], from: string, to: string | null, except: string | null = null): Promise<Map<string, Peak>> {
  const rows = await many<Peak>(
    tx,
    `with t as (select * from (${bedsTaken("$1::date")}) x
                 where x.room_id = any($2::uuid[]) and (x.d2 is null or (x.d2 >= $3::date and x.d2 >= x.d1)) and ($4::date is null or x.d1 <= $4) and ($5::uuid is null or x.id <> $5)),
          pts as (select r.id as room_id, $3::date as d from unnest($2::uuid[]) r(id) union select room_id, d1 from t where d1 > $3::date),
          c as (select pts.room_id, pts.d, count(t.id)::int as used from pts left join t on t.room_id=pts.room_id and t.d1 <= pts.d and (t.d2 is null or t.d2 >= pts.d) group by pts.room_id, pts.d)
     select distinct on (room_id) room_id, d as on, used from c order by room_id, used desc, d`,
    [ctx.today, roomIds, from, to, except],
  );
  return new Map(rows.map((r) => [r.room_id, r]));
}

// ───────────── Dormitories ─────────────

export interface DormitoryRow {
  id: string;
  name: string;
  campus_id: string;
  campus_name: string;
  rules_note: string | null;
  archived: boolean;
}
const DORM_SQL = "select d.id, d.name, d.campus_id, c.name as campus_name, d.rules_note, d.archived_at is not null as archived from dormitories d join campuses c on c.id=d.campus_id";

async function dormitoryIn(tx: Queryable, ctx: WorkspaceCtx, id: string): Promise<DormitoryRow> {
  if (!isUuid(id)) throw notFound();
  const d = await one<DormitoryRow>(tx, `${DORM_SQL} where d.id=$1`, [id]);
  if (!d || !inCampusScope(ctx, "dormitory.manage", d.campus_id)) throw notFound();
  return d;
}

const dormitorySchema = z.object({ id: optUuid, name: text(120), campusId: z.string().uuid("v.required"), rules: opt(4000) });

/** Add or change a dormitory. The rules are the institution's own wording. */
export async function saveDormitory(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  gate(ctx);
  const d = parse(dormitorySchema, input);
  if (!inCampusScope(ctx, "dormitory.manage", d.campusId)) throw invalid({ campusId: "v.invalid" });
  try {
    return await ctxTx(ctx, async (tx) => {
      if (d.id) {
        const cur = await dormitoryIn(tx, ctx, d.id);
        if (cur.archived) throw conflict("dormitories.error.dormitoryArchived");
        // The building stays where it is: rooms and history belong to its campus.
        if (cur.campus_id !== d.campusId) throw invalid({ campusId: "dormitories.error.campusFixed" });
        await tx.query("update dormitories set name=$2, rules_note=$3 where id=$1", [d.id, d.name, d.rules]);
        await audit(tx, ctx.institution.id, "dormitory.changed", "dormitory", d.id, { rulesChanged: cur.rules_note !== d.rules });
        return { id: d.id, replayed: false };
      }
      if (!(await one(tx, "select 1 from campuses where id=$1 and archived_at is null", [d.campusId]))) throw invalid({ campusId: "v.invalid" });
      const r = (await one<{ id: string }>(tx, "insert into dormitories (institution_id, campus_id, name, rules_note, created_by) values ($1,$2,$3,$4,$5) returning id", [ctx.institution.id, d.campusId, d.name, d.rules, ctx.user.id]))!;
      await audit(tx, ctx.institution.id, "dormitory.added", "dormitory", r.id, {});
      return { id: r.id, replayed: false };
    });
  } catch (e) {
    if (!isUniqueViolation(e, "dormitories_name_uq")) throw e;
    // A repeated "add" after a lost answer finds its own first result.
    const mine = d.id
      ? null
      : await ctxTx(ctx, (tx) =>
          one<{ id: string }>(tx, "select id from dormitories where campus_id=$1 and lower(name)=lower($2) and archived_at is null and created_by=$3 and rules_note is not distinct from $4", [d.campusId, d.name, ctx.user.id, d.rules]),
        );
    if (mine) return { id: mine.id, replayed: true };
    throw invalid({ name: "dormitories.error.dormitoryName" });
  }
}

/** Archive a dormitory without people or reservations, or bring it back. */
export async function setDormitoryArchived(ctx: WorkspaceCtx, id: string, archived: boolean): Promise<void> {
  gate(ctx);
  try {
    await ctxTx(ctx, async (tx) => {
      await dormitoryIn(tx, ctx, id);
      // The room locks make new stays wait; they read the dormitory again afterwards.
      await many(tx, "select id from dormitory_rooms where dormitory_id=$1 order by id for update", [id]);
      const cur = await dormitoryIn(tx, ctx, id);
      if (cur.archived === archived) return;
      if (archived) await assertEmpty(tx, "s.room_id in (select r.id from dormitory_rooms r where r.dormitory_id=$1)", id, "dormitories.error.dormitoryInUse");
      await tx.query("update dormitories set archived_at=case when $2::boolean then now() end where id=$1", [id, archived]);
      await audit(tx, ctx.institution.id, archived ? "dormitory.archived" : "dormitory.restored", "dormitory", id, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "dormitories_name_uq")) throw conflict("dormitories.error.dormitoryName");
    throw e;
  }
}

/** `where` comes from this module only. */
async function assertEmpty(tx: Queryable, where: string, id: string, key: string) {
  const n = (await one<{ living: number; reserved: number }>(
    tx,
    `select count(*) filter (where s.status='checked_in')::int as living, count(*) filter (where s.status='reserved')::int as reserved from dormitory_stays s where ${where}`,
    [id],
  ))!;
  if (n.living || n.reserved) throw conflict(key, { ...n });
}

// ───────────── Rooms ─────────────

export interface RoomRow {
  id: string;
  name: string;
  floor: string | null;
  beds: number;
  archived: boolean;
  dormitory_id: string;
  dormitory_name: string;
  dormitory_archived: boolean;
  campus_id: string;
  campus_name: string;
}
const ROOM_SQL = `select r.id, r.name, r.floor, r.beds, r.archived_at is not null as archived, r.dormitory_id, d.name as dormitory_name, d.archived_at is not null as dormitory_archived, d.campus_id, c.name as campus_name
                    from dormitory_rooms r join dormitories d on d.id=r.dormitory_id join campuses c on c.id=d.campus_id`;

async function roomIn(tx: Queryable, ctx: WorkspaceCtx, id: string): Promise<RoomRow> {
  if (!isUuid(id)) throw notFound();
  const r = await one<RoomRow>(tx, `${ROOM_SQL} where r.id=$1`, [id]);
  if (!r || !inCampusScope(ctx, "dormitory.manage", r.campus_id)) throw notFound();
  return r;
}

/** Lock rooms in a fixed order, then read them. Every room must be in the caller's campuses. */
async function lockRooms(tx: Queryable, ctx: WorkspaceCtx, ids: string[]): Promise<Map<string, RoomRow>> {
  const wanted = [...new Set(ids)];
  if (!wanted.every(isUuid)) throw notFound();
  await many(tx, "select id from dormitory_rooms where id = any($1::uuid[]) order by id for update", [wanted]);
  const out = new Map<string, RoomRow>();
  for (const id of wanted) out.set(id, await roomIn(tx, ctx, id));
  return out;
}

const bedsField = z.coerce.number("dormitories.error.bedsRange").int("dormitories.error.bedsRange").min(1, "dormitories.error.bedsRange").max(100, "dormitories.error.bedsRange");
const roomSchema = z.object({ id: optUuid, dormitoryId: uuid, name: text(60), floor: opt(40), beds: bedsField });

export async function saveRoom(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  gate(ctx);
  const d = parse(roomSchema, input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const dorm = await dormitoryIn(tx, ctx, d.dormitoryId);
      if (dorm.archived) throw conflict("dormitories.error.dormitoryArchived");
      if (!d.id) {
        const r = (await one<{ id: string }>(tx, "insert into dormitory_rooms (institution_id, dormitory_id, name, floor, beds) values ($1,$2,$3,$4,$5) returning id", [ctx.institution.id, dorm.id, d.name, d.floor, d.beds]))!;
        await audit(tx, ctx.institution.id, "dormitory.room_added", "dormitory_room", r.id, { beds: d.beds });
        return { id: r.id, replayed: false };
      }
      const cur = (await lockRooms(tx, ctx, [d.id])).get(d.id)!;
      if (cur.dormitory_id !== dorm.id) throw notFound();
      if (cur.archived) throw conflict("dormitories.error.roomArchived");
      if (d.beds < cur.beds) {
        const p = (await peaks(tx, ctx, [cur.id], ctx.today, null)).get(cur.id)!;
        if (p.used > d.beds) throw conflict("dormitories.error.bedsBelowUse", { used: p.used, beds: d.beds, date: p.on });
      }
      await tx.query("update dormitory_rooms set name=$2, floor=$3, beds=$4 where id=$1", [cur.id, d.name, d.floor, d.beds]);
      if (d.beds !== cur.beds) await audit(tx, ctx.institution.id, "dormitory.room_beds", "dormitory_room", cur.id, { from: cur.beds, to: d.beds });
      return { id: cur.id, replayed: false };
    });
  } catch (e) {
    if (!isUniqueViolation(e, "dormitory_rooms_name_uq")) throw e;
    const same = d.id
      ? null
      : await ctxTx(ctx, (tx) =>
          one<{ id: string }>(tx, "select id from dormitory_rooms where dormitory_id=$1 and lower(name)=lower($2) and archived_at is null and floor is not distinct from $3 and beds=$4", [d.dormitoryId, d.name, d.floor, d.beds]),
        );
    if (same) return { id: same.id, replayed: true };
    throw invalid({ name: "dormitories.error.roomName" });
  }
}

/** Archive a room without people or reservations, or bring it back. */
export async function setRoomArchived(ctx: WorkspaceCtx, id: string, archived: boolean): Promise<void> {
  gate(ctx);
  try {
    await ctxTx(ctx, async (tx) => {
      const r = (await lockRooms(tx, ctx, [id])).get(id)!;
      if (r.archived === archived) return;
      if (archived) await assertEmpty(tx, "s.room_id=$1", id, "dormitories.error.roomInUse");
      await tx.query("update dormitory_rooms set archived_at=case when $2::boolean then now() end where id=$1", [id, archived]);
      await audit(tx, ctx.institution.id, archived ? "dormitory.room_archived" : "dormitory.room_restored", "dormitory_room", id, {});
    });
  } catch (e) {
    if (isUniqueViolation(e, "dormitory_rooms_name_uq")) throw conflict("dormitories.error.roomName");
    throw e;
  }
}

// ───────────── Overview for a date ─────────────

export interface BedCount {
  beds: number;
  /** Checked in on that date. */
  in_use: number;
  /** Kept for someone who hasn't checked in. */
  reserved: number;
  free: number;
}

/** Beds of every room `r` on date $2, as two columns; $1 is today. */
const COUNTS = `cross join lateral (
    select count(*) filter (where t.status <> 'reserved' and t.checked_in_on <= $2::date)::int as in_use,
           count(*) filter (where t.status = 'reserved' or t.checked_in_on > $2::date)::int as reserved
      from (${bedsTaken("$1::date")} and s.room_id=r.id) t where t.d1 <= $2::date and (t.d2 is null or t.d2 >= $2::date)) n`;

export async function listDormitories(ctx: WorkspaceCtx, f: { date?: string; campusId?: string; archived?: boolean } = {}): Promise<{ date: string; rows: (DormitoryRow & BedCount & { rooms: number })[] }> {
  gate(ctx);
  const day = isIsoDate(f.date) ? f.date : ctx.today;
  return ctxTx(ctx, async (tx) => ({
    date: day,
    rows: await many(
      tx,
      `select x.*, b.* from (${DORM_SQL}) x cross join lateral (
          select count(*)::int as rooms, coalesce(sum(r.beds), 0)::int as beds, coalesce(sum(n.in_use), 0)::int as in_use, coalesce(sum(n.reserved), 0)::int as reserved,
                 coalesce(sum(greatest(r.beds - n.in_use - n.reserved, 0)), 0)::int as free
            from dormitory_rooms r ${COUNTS} where r.dormitory_id=x.id and r.archived_at is null) b
        where ($3::uuid[] is null or x.campus_id = any($3)) and ($4::uuid is null or x.campus_id=$4) and x.archived=$5 order by lower(x.name), x.id`,
      [ctx.today, day, scopeOf(ctx), isUuid(f.campusId) ? f.campusId : null, f.archived ?? false],
    ),
  }));
}

export interface RoomListRow extends BedCount {
  id: string;
  name: string;
  floor: string | null;
}

/** One dormitory with its rooms on a chosen date. */
export async function getDormitory(
  ctx: WorkspaceCtx,
  id: string,
  f: { date?: string; q?: string; onlyFree?: boolean; archived?: boolean; page?: number } = {},
): Promise<{ dormitory: DormitoryRow; date: string; totals: BedCount & { rooms: number }; rooms: RoomListRow[]; total: number; page: number }> {
  gate(ctx);
  const day = isIsoDate(f.date) ? f.date : ctx.today;
  const page = pageNo(f.page);
  return ctxTx(ctx, async (tx) => {
    const dormitory = await dormitoryIn(tx, ctx, id);
    const totals = (await one<BedCount & { rooms: number }>(
      tx,
      `select count(*)::int as rooms, coalesce(sum(r.beds), 0)::int as beds, coalesce(sum(n.in_use), 0)::int as in_use, coalesce(sum(n.reserved), 0)::int as reserved,
              coalesce(sum(greatest(r.beds - n.in_use - n.reserved, 0)), 0)::int as free
         from dormitory_rooms r ${COUNTS} where r.dormitory_id=$3 and r.archived_at is null`,
      [ctx.today, day, id],
    ))!;
    const rows = await many<RoomListRow & { total: number }>(
      tx,
      `select r.id, r.name, r.floor, r.beds, n.in_use, n.reserved, greatest(r.beds - n.in_use - n.reserved, 0) as free, count(*) over()::int as total
         from dormitory_rooms r ${COUNTS}
        where r.dormitory_id=$3 and (r.archived_at is not null)=$4 and ($5::text is null or r.name ilike $5 or r.floor ilike $5) and (not $6::boolean or r.beds > n.in_use + n.reserved)
        order by r.floor nulls first, lower(r.name), r.id limit ${PAGE_SIZE} offset $7`,
      [ctx.today, day, id, f.archived ?? false, like(f.q), f.onlyFree ?? false, (page - 1) * PAGE_SIZE],
    );
    return { dormitory, date: day, totals, rooms: rows.map(({ total: _total, ...r }) => r), total: rows[0]?.total ?? 0, page };
  });
}

export async function getRoom(ctx: WorkspaceCtx, id: string): Promise<{ room: RoomRow & BedCount; now: StayRow[]; reserved: StayRow[]; past: StayRow[] }> {
  gate(ctx);
  return ctxTx(ctx, async (tx) => {
    const room = await roomIn(tx, ctx, id);
    const n = (await one<BedCount>(tx, `select n.in_use, n.reserved, greatest(r.beds - n.in_use - n.reserved, 0) as free from dormitory_rooms r ${COUNTS} where r.id=$3`, [ctx.today, ctx.today, id]))!;
    const stays = (status: StayStatus, order: string) => stayRows(tx, ctx, "s.room_id=$2 and s.status=$3", [id, status], order, `limit ${PAGE_SIZE}`);
    return {
      room: { ...room, ...n, beds: room.beds },
      now: await stays("checked_in", "lower(p.display_name), s.id"),
      reserved: await stays("reserved", "s.start_date, lower(p.display_name), s.id"),
      past: await stays("checked_out", "s.checked_out_on desc, s.id"),
    };
  });
}

// ───────────── Stays: lists ─────────────

export interface StayRow {
  id: string;
  person_id: string;
  display_name: string;
  local_name: string | null;
  number: string;
  class_name: string | null;
  room_id: string;
  room_name: string;
  dormitory_id: string;
  dormitory_name: string;
  status: StayStatus;
  start_date: string;
  end_date: string | null;
  checked_in_on: string | null;
  checked_out_on: string | null;
  moved_from_stay_id: string | null;
  close_reason: string | null;
  version: number;
  /** Planned end has passed, still checked in. */
  overstay: boolean;
  /** Reserved from an earlier date, not checked in yet. */
  late: boolean;
  /** The whole reserved period passed without a check-in. */
  lapsed: boolean;
  /** The student record is no longer active, but a bed is still held. */
  inactive: boolean;
}

/** `where` and `order` come from this module only, never from input; $1 is always today. */
const stayRows = (tx: Queryable, ctx: WorkspaceCtx, where: string, params: unknown[], order: string, limit = "") =>
  many<StayRow & { total: number }>(
    tx,
    `select s.id, s.person_id, p.display_name, p.local_name, sp.student_number as number, ${classOn("s.person_id", "$1::date")} as class_name,
            s.room_id, r.name as room_name, r.dormitory_id, d.name as dormitory_name, s.status, s.start_date, s.end_date, s.checked_in_on, s.checked_out_on, s.moved_from_stay_id, s.close_reason, s.version,
            ${overstayed("s", "$1::date")} as overstay,
            (s.status='reserved' and s.start_date < $1::date and (s.end_date is null or s.end_date >= $1::date)) as late,
            (s.status='reserved' and s.end_date is not null and s.end_date < $1::date) as lapsed,
            (s.status in ('reserved','checked_in') and sp.status <> 'active') as inactive, count(*) over()::int as total
       from dormitory_stays s join people p on p.id=s.person_id join student_profiles sp on sp.person_id=s.person_id
       join dormitory_rooms r on r.id=s.room_id join dormitories d on d.id=r.dormitory_id
      where ${where} order by ${order} ${limit}`,
    [ctx.today, ...params],
  );

export async function listStays(ctx: WorkspaceCtx, f: { q?: string; dormitoryId?: string; status?: StayStatus; page?: number } = {}): Promise<{ rows: StayRow[]; total: number; page: number }> {
  gate(ctx);
  const page = pageNo(f.page);
  return ctxTx(ctx, async (tx) => {
    const rows = await stayRows(
      tx,
      ctx,
      `($2::uuid[] is null or d.campus_id = any($2)) and ($3::uuid is null or d.id=$3) and (case when $4::text is null then s.status in ('reserved','checked_in') else s.status=$4 end)
         and ($5::text is null or p.display_name ilike $5 or p.local_name ilike $5 or p.latin_name ilike $5 or sp.student_number ilike $5 or r.name ilike $5)`,
      [scopeOf(ctx), isUuid(f.dormitoryId) ? f.dormitoryId : null, f.status ?? null, like(f.q), (page - 1) * PAGE_SIZE],
      "lower(p.display_name), s.start_date desc, s.id",
      `limit ${PAGE_SIZE} offset $6`,
    );
    return { rows, total: rows[0]?.total ?? 0, page };
  });
}

export async function getStay(ctx: WorkspaceCtx, id: string): Promise<{ stay: StayRow; rules: string | null; history: StayRow[] }> {
  gate(ctx);
  if (!isUuid(id)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const [stay] = await stayRows(tx, ctx, "s.id=$2 and ($3::uuid[] is null or d.campus_id = any($3))", [id, scopeOf(ctx)], "s.id");
    if (!stay) throw notFound();
    const d = await one<{ rules_note: string | null }>(tx, "select rules_note from dormitories where id=$1", [stay.dormitory_id]);
    const history = await stayRows(tx, ctx, "s.person_id=$2 and s.id<>$3 and ($4::uuid[] is null or d.campus_id = any($4))", [stay.person_id, id, scopeOf(ctx)], "s.start_date desc, s.created_at desc", "limit 20");
    return { stay, rules: d!.rules_note, history };
  });
}

export interface DormitoryAttention {
  inactive: StayRow[];
  overstays: StayRow[];
  late: StayRow[];
  lapsed: StayRow[];
  /** Rooms where more people need a bed today than there are beds. */
  overfull: { room_id: string; room_name: string; dormitory_name: string; beds: number; used: number }[];
}

/** Things a person must decide. Nothing here is changed automatically. */
export async function dormitoryAttention(ctx: WorkspaceCtx): Promise<DormitoryAttention> {
  gate(ctx);
  return ctxTx(ctx, async (tx) => {
    const rows = await stayRows(
      tx,
      ctx,
      `s.status in ('reserved','checked_in') and ($2::uuid[] is null or d.campus_id = any($2)) and (sp.status <> 'active' or ${overstayed("s", "$1::date")} or (s.status='reserved' and s.start_date < $1::date))`,
      [scopeOf(ctx)],
      "coalesce(s.end_date, s.start_date), lower(p.display_name), s.id",
    );
    return {
      inactive: rows.filter((r) => r.inactive),
      overstays: rows.filter((r) => r.overstay),
      late: rows.filter((r) => r.late),
      lapsed: rows.filter((r) => r.lapsed),
      overfull: await many<DormitoryAttention["overfull"][number]>(
        tx,
        `select r.id as room_id, r.name as room_name, d.name as dormitory_name, r.beds, n.in_use + n.reserved as used from dormitory_rooms r join dormitories d on d.id=r.dormitory_id ${COUNTS}
          where r.beds < n.in_use + n.reserved and ($3::uuid[] is null or d.campus_id = any($3)) order by lower(d.name), lower(r.name)`,
        [ctx.today, ctx.today, scopeOf(ctx)],
      ),
    };
  });
}

// ───────────── Placing people ─────────────

export async function findResidents(ctx: WorkspaceCtx, q: string): Promise<ServicePerson[]> {
  gate(ctx);
  return findServicePeople(ctx, "dormitory.manage", q, ["learner"]);
}

export interface RoomChoice {
  id: string;
  name: string;
  floor: string | null;
  dormitory_id: string;
  dormitory_name: string;
  campus_name: string;
  rules_note: string | null;
  beds: number;
  /** Beds free on every date of the period. */
  free: number;
}

/** Rooms with a bed free on every date of a period. */
export async function freeRooms(ctx: WorkspaceCtx, f: { start?: string; end?: string | null; dormitoryId?: string; exceptStayId?: string } = {}): Promise<RoomChoice[]> {
  gate(ctx);
  const from = isIsoDate(f.start) ? f.start : ctx.today;
  const to = isIsoDate(f.end) && f.end >= from ? f.end : null;
  return ctxTx(ctx, async (tx) => {
    const rooms = await many<Omit<RoomChoice, "free">>(
      tx,
      `select r.id, r.name, r.floor, r.dormitory_id, d.name as dormitory_name, c.name as campus_name, d.rules_note, r.beds
         from dormitory_rooms r join dormitories d on d.id=r.dormitory_id join campuses c on c.id=d.campus_id
        where r.archived_at is null and d.archived_at is null and ($1::uuid[] is null or d.campus_id = any($1)) and ($2::uuid is null or d.id=$2) order by lower(d.name), r.floor nulls first, lower(r.name), r.id`,
      [scopeOf(ctx), isUuid(f.dormitoryId) ? f.dormitoryId : null],
    );
    const used = await peaks(tx, ctx, rooms.map((r) => r.id), from, to, isUuid(f.exceptStayId) ? f.exceptStayId : null);
    return rooms.map((r) => ({ ...r, free: Math.max(0, r.beds - (used.get(r.id)?.used ?? 0)) })).filter((r) => r.free > 0);
  });
}

/** Refuse unless one more bed is free on every date of the period. The caller holds the room lock. */
async function assertBed(tx: Queryable, ctx: WorkspaceCtx, room: RoomRow, from: string, to: string | null, except: string | null) {
  const p = (await peaks(tx, ctx, [room.id], from, to, except)).get(room.id)!;
  if (p.used >= room.beds) throw conflict("dormitories.error.full", { room: room.name, used: p.used, beds: room.beds, date: p.on });
}
const assertOpenRoom = (room: RoomRow) => {
  if (room.archived || room.dormitory_archived) throw conflict("dormitories.error.roomArchived");
};

/** Two places on one date for one person: earlier stays count until the day they checked out. */
async function assertNoOverlap(tx: Queryable, ctx: WorkspaceCtx, personId: string, from: string, except: string | null) {
  const c = await one<{ checked_out_on: string }>(tx, "select max(checked_out_on) as checked_out_on from dormitory_stays where person_id=$1 and status='checked_out' and checked_out_on > $2 and ($3::uuid is null or id <> $3)", [personId, from, except]);
  if (c?.checked_out_on) throw conflict("dormitories.error.earlierStay", { date: c.checked_out_on });
}

const lockPerson = (tx: Queryable, id: string) => one(tx, "select id from people where id=$1 for no key update", [id]);

interface Stay {
  id: string;
  person_id: string;
  room_id: string;
  status: StayStatus;
  start_date: string;
  end_date: string | null;
  checked_in_on: string | null;
  checked_out_on: string | null;
  moved_from_stay_id: string | null;
  close_reason: string | null;
  version: number;
}
const STAY_COLS = "id, person_id, room_id, status, start_date, end_date, checked_in_on, checked_out_on, moved_from_stay_id, close_reason, version";

/** Lock person, rooms and stay, in that order. Person and room of a stay never change. */
async function lockStay(tx: Queryable, ctx: WorkspaceCtx, stayId: string, alsoRoom?: string): Promise<{ stay: Stay; rooms: Map<string, RoomRow> }> {
  const head = await one<{ person_id: string; room_id: string }>(tx, "select person_id, room_id from dormitory_stays where id=$1", [stayId]);
  if (!head) throw notFound();
  await lockPerson(tx, head.person_id);
  const rooms = await lockRooms(tx, ctx, alsoRoom ? [head.room_id, alsoRoom] : [head.room_id]);
  const stay = (await one<Stay>(tx, `select ${STAY_COLS} from dormitory_stays where id=$1 for update`, [stayId]))!;
  return { stay, rooms };
}

const assertVersion = (s: Stay, v: number) => {
  if (s.version !== v) throw conflict("dormitories.error.changed");
};
async function assertActive(tx: Queryable, personId: string) {
  const p = await one<{ status: string }>(tx, "select status from student_profiles where person_id=$1", [personId]);
  if (p?.status !== "active") throw conflict("dormitories.error.inactive");
}

/** A request key that was used before returns its stay, or is a conflict when the input differs. */
async function replay(tx: Queryable, key: string, same: (s: Stay) => boolean): Promise<string | null> {
  const s = await one<Stay>(tx, `select ${STAY_COLS} from dormitory_stays where request_key=$1`, [key]);
  if (!s) return null;
  if (!same(s)) throw conflict("dormitories.error.requestKey");
  return s.id;
}

const reserveSchema = z
  .object({
    requestKey,
    personId: z.string().uuid("v.required"),
    roomId: z.string().uuid("dormitories.error.chooseRoom"),
    startDate: date,
    endDate: optDate,
    /** They are here already: check in on the start date in the same step. */
    checkIn: z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean()),
  })
  .superRefine((d, c) => {
    if (d.endDate && d.endDate < d.startDate) c.addIssue({ code: "custom", path: ["endDate"], message: "v.dateOrder" });
  });

/** Reserve a bed for a learner, or check them in directly when they have already arrived. */
export async function reserveBed(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  gate(ctx);
  const d = parse(reserveSchema, input);
  return ctxTx(ctx, async (tx) => {
    await lockPerson(tx, d.personId);
    const p = await servicePerson(tx, ctx, "dormitory.manage", d.personId, ["learner"]);
    const room = (await lockRooms(tx, ctx, [d.roomId])).get(d.roomId)!;
    const again = await replay(
      tx,
      d.requestKey,
      (s) => s.person_id === p.person_id && s.room_id === d.roomId && s.start_date === d.startDate && !s.moved_from_stay_id && (s.version > 1 || (s.end_date === d.endDate && (s.status === "checked_in") === d.checkIn)),
    );
    if (again) return { id: again, replayed: true };
    if (d.startDate < addDays(ctx.today, -START_BACK_DAYS)) throw invalid({ startDate: "dormitories.error.startTooEarly" });
    if (d.checkIn && d.startDate > ctx.today) throw invalid({ startDate: "dormitories.error.checkInFuture" });
    if (d.endDate && d.endDate < ctx.today) throw invalid({ endDate: "dormitories.error.endPast" });
    assertOpenRoom(room);
    const open = await one<{ status: StayStatus }>(tx, "select status from dormitory_stays where person_id=$1 and status in ('reserved','checked_in')", [p.person_id]);
    if (open) throw conflict(open.status === "reserved" ? "dormitories.error.hasReservation" : "dormitories.error.hasRoom");
    await assertNoOverlap(tx, ctx, p.person_id, d.startDate, null);
    await assertBed(tx, ctx, room, d.startDate, d.endDate, null);
    const r = (await one<{ id: string }>(
      tx,
      "insert into dormitory_stays (institution_id, room_id, person_id, status, start_date, end_date, checked_in_on, request_key, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id",
      [ctx.institution.id, room.id, p.person_id, d.checkIn ? "checked_in" : "reserved", d.startDate, d.endDate, d.checkIn ? d.startDate : null, d.requestKey, ctx.user.id],
    ))!;
    await audit(tx, ctx.institution.id, d.checkIn ? "dormitory.checked_in" : "dormitory.reserved", "person", p.person_id, { stayId: r.id, roomId: room.id, startDate: d.startDate, endDate: d.endDate });
    return { id: r.id, replayed: false };
  });
}

const stayStep = { stayId: uuid, version };

/** The learner arrived. An early arrival needs a free bed on the extra dates too. */
export async function checkIn(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gate(ctx);
  const d = parse(z.object({ ...stayStep, date }), input);
  return ctxTx(ctx, async (tx) => {
    const { stay: s, rooms } = await lockStay(tx, ctx, d.stayId);
    if (s.status === "checked_in" && s.checked_in_on === d.date) return { replayed: true };
    if (s.status !== "reserved") throw conflict("dormitories.error.notReserved");
    assertVersion(s, d.version);
    if (d.date > ctx.today) throw invalid({ date: "dormitories.error.futureDate" });
    if (d.date < addDays(ctx.today, -START_BACK_DAYS)) throw invalid({ date: "dormitories.error.startTooEarly" });
    if (s.end_date && s.end_date < d.date) throw conflict("dormitories.error.endBeforeCheckIn");
    await assertActive(tx, s.person_id);
    const room = rooms.get(s.room_id)!;
    assertOpenRoom(room);
    await assertNoOverlap(tx, ctx, s.person_id, d.date, s.id);
    // Also catches someone who should have left but is still in the bed.
    await assertBed(tx, ctx, room, d.date, s.end_date, s.id);
    await tx.query("update dormitory_stays set status='checked_in', checked_in_on=$2, version=version+1 where id=$1", [s.id, d.date]);
    await audit(tx, ctx.institution.id, "dormitory.checked_in", "person", s.person_id, { stayId: s.id, roomId: s.room_id, date: d.date });
    return { replayed: false };
  });
}

/** Change or remove the planned end. A longer stay needs a free bed on every added date. */
export async function changeStayEnd(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gate(ctx);
  const d = parse(z.object({ ...stayStep, endDate: optDate }), input);
  return ctxTx(ctx, async (tx) => {
    const { stay: s, rooms } = await lockStay(tx, ctx, d.stayId);
    if (s.status !== "reserved" && s.status !== "checked_in") throw conflict("dormitories.error.stayClosed");
    if (s.end_date === d.endDate) return { replayed: true };
    assertVersion(s, d.version);
    if (d.endDate && d.endDate < s.start_date) throw invalid({ endDate: "v.dateOrder" });
    if (d.endDate && d.endDate < ctx.today) throw invalid({ endDate: s.status === "checked_in" ? "dormitories.error.endPastCheckOut" : "dormitories.error.endPast" });
    await assertBed(tx, ctx, rooms.get(s.room_id)!, s.start_date > ctx.today ? s.start_date : ctx.today, d.endDate, s.id);
    await tx.query("update dormitory_stays set end_date=$2, version=version+1 where id=$1", [s.id, d.endDate]);
    await audit(tx, ctx.institution.id, "dormitory.end_changed", "person", s.person_id, { stayId: s.id, from: s.end_date, to: d.endDate });
    return { replayed: false };
  });
}

/** The learner left. The bed is free from this date on. */
export async function checkOut(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gate(ctx);
  const d = parse(z.object({ ...stayStep, date, reason: opt(300) }), input);
  return ctxTx(ctx, async (tx) => {
    const { stay: s } = await lockStay(tx, ctx, d.stayId);
    if (s.status === "checked_out" && s.checked_out_on === d.date && s.close_reason === d.reason) return { replayed: true };
    if (s.status !== "checked_in") throw conflict("dormitories.error.notCheckedIn");
    assertVersion(s, d.version);
    if (d.date > ctx.today) throw invalid({ date: "dormitories.error.futureDate" });
    if (d.date < s.checked_in_on!) throw invalid({ date: "dormitories.error.outBeforeIn" });
    await closeStay(tx, ctx, s, "checked_out", d.date, d.reason);
    await audit(tx, ctx.institution.id, "dormitory.checked_out", "person", s.person_id, { stayId: s.id, roomId: s.room_id, date: d.date });
    return { replayed: false };
  });
}

const closeStay = (tx: Queryable, ctx: WorkspaceCtx, s: Stay, status: "checked_out" | "cancelled", on: string | null, reason: string | null) =>
  tx.query("update dormitory_stays set status=$2, checked_out_on=$3, close_reason=$4, closed_by=$5, version=version+1 where id=$1", [s.id, status, on, reason, ctx.user.id]);

export async function cancelReservation(ctx: WorkspaceCtx, input: unknown): Promise<{ replayed: boolean }> {
  gate(ctx);
  const d = parse(z.object({ ...stayStep, reason: opt(300) }), input);
  return ctxTx(ctx, async (tx) => {
    const { stay: s } = await lockStay(tx, ctx, d.stayId);
    if (s.status === "cancelled") return { replayed: true };
    if (s.status !== "reserved") throw conflict("dormitories.error.notReserved");
    assertVersion(s, d.version);
    await closeStay(tx, ctx, s, "cancelled", null, d.reason);
    await audit(tx, ctx.institution.id, "dormitory.reservation_cancelled", "person", s.person_id, { stayId: s.id, roomId: s.room_id });
    return { replayed: false };
  });
}

const moveSchema = z.object({ ...stayStep, requestKey, roomId: z.string().uuid("dormitories.error.chooseRoom"), date, endDate: optDate, reason: opt(300) }).superRefine((d, c) => {
  if (d.endDate && d.endDate < d.date) c.addIssue({ code: "custom", path: ["endDate"], message: "v.dateOrder" });
});

/**
 * Move to another room in one step. A resident checks out of the old room and into the new one on
 * the same date; a reservation is cancelled and made again. Both stays stay linked.
 */
export async function moveStay(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  gate(ctx);
  const d = parse(moveSchema, input);
  return ctxTx(ctx, async (tx) => {
    const { stay: s, rooms } = await lockStay(tx, ctx, d.stayId, d.roomId);
    const again = await replay(tx, d.requestKey, (n) => n.moved_from_stay_id === s.id && n.room_id === d.roomId && n.start_date === d.date && (n.version > 1 || n.end_date === d.endDate));
    if (again) return { id: again, replayed: true };
    if (s.status !== "reserved" && s.status !== "checked_in") throw conflict("dormitories.error.stayClosed");
    assertVersion(s, d.version);
    if (d.roomId === s.room_id) throw invalid({ roomId: "dormitories.error.sameRoom" });
    const living = s.status === "checked_in";
    if (living && d.date > ctx.today) throw invalid({ date: "dormitories.error.futureDate" });
    if (living && d.date < s.checked_in_on!) throw invalid({ date: "dormitories.error.outBeforeIn" });
    if (!living && d.date < addDays(ctx.today, -START_BACK_DAYS)) throw invalid({ date: "dormitories.error.startTooEarly" });
    if (d.endDate && d.endDate < ctx.today) throw invalid({ endDate: "dormitories.error.endPast" });
    await assertActive(tx, s.person_id);
    const room = rooms.get(d.roomId)!;
    assertOpenRoom(room);
    await closeStay(tx, ctx, s, living ? "checked_out" : "cancelled", living ? d.date : null, d.reason);
    await assertNoOverlap(tx, ctx, s.person_id, d.date, s.id);
    await assertBed(tx, ctx, room, d.date, d.endDate, null);
    const r = (await one<{ id: string }>(
      tx,
      `insert into dormitory_stays (institution_id, room_id, person_id, status, start_date, end_date, checked_in_on, moved_from_stay_id, request_key, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [ctx.institution.id, room.id, s.person_id, s.status, d.date, d.endDate, living ? d.date : null, s.id, d.requestKey, ctx.user.id],
    ))!;
    await audit(tx, ctx.institution.id, "dormitory.moved", "person", s.person_id, { fromStayId: s.id, stayId: r.id, fromRoomId: s.room_id, roomId: room.id, date: d.date });
    return { id: r.id, replayed: false };
  });
}

// ───────────── My room (learners) ─────────────

export interface MyStay {
  id: string;
  status: StayStatus;
  room_name: string;
  floor: string | null;
  dormitory_name: string;
  campus_name: string;
  rules_note: string | null;
  start_date: string;
  end_date: string | null;
  checked_in_on: string | null;
  checked_out_on: string | null;
}

/** The learner's own room, reservation and history. Never who else lives there. */
export async function myRoom(ctx: WorkspaceCtx): Promise<{ current: MyStay | null; history: MyStay[] }> {
  assertModule(ctx, "dormitories");
  if (!ctx.isStudent) throw forbidden();
  const rows = await ctxTx(ctx, (tx) =>
    many<MyStay>(
      tx,
      `select s.id, s.status, r.name as room_name, r.floor, d.name as dormitory_name, c.name as campus_name, d.rules_note, s.start_date, s.end_date, s.checked_in_on, s.checked_out_on
         from dormitory_stays s join dormitory_rooms r on r.id=s.room_id join dormitories d on d.id=r.dormitory_id join campuses c on c.id=d.campus_id
        where s.person_id=$1 order by s.start_date desc, s.created_at desc limit 50`,
      [ctx.personId],
    ),
  );
  const current = rows.find((r) => r.status === "checked_in" || r.status === "reserved") ?? null;
  return { current, history: rows.filter((r) => r !== current) };
}
