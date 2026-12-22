// The read-only API under /api/v1/. A key belongs to an institution, not to a person: it reads what
// its scopes name, for the whole institution, and nothing else. Every read runs through tenantTx(),
// so row-level security keeps it inside that institution whatever this file does.
//
// Fields are listed one by one in RESOURCES. Birth dates, contact details, guardians, HR records,
// notes and reasons are never selected. Documented in docs/API.md; adding a field is fine, renaming
// or removing one breaks other people's programs.
import { z } from "zod";
import { many, systemQuery, tenantTx } from "../db";
import { AppError } from "../errors";
import { loadPlanState } from "../access/context";
import { hashToken } from "../auth/password";
import { rateLimit } from "../auth/rate-limit";
import { addDays, isIsoDate } from "@/lib/dates";
import { API_SCOPES, type ApiScope } from "@/lib/integrations";
import { planIncludes, type ModuleKey } from "@/lib/templates";

export const API_KEY_PREFIX = "tdk_";
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;
/** Requests per key and minute. */
export const KEY_LIMIT = 120;
/** Refused requests per IP address in ten minutes. */
export const BAD_KEY_LIMIT = 30;

/** isIsoDate() lets 31 February through, which the database would refuse. */
const isRealDate = (s: string) => isIsoDate(s) && addDays(s, 0) === s;

class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public headers: Record<string, string> = {},
  ) {
    super(message);
  }
}
const badParameter = (message: string) => new ApiError(400, "invalid_parameter", message);

// ───────────── Resources ─────────────

type Row = Record<string, unknown> & { _after: unknown[] };
interface Resource {
  /** The school module the records belong to. */
  module: ModuleKey;
  /** $1 today, $2 limit, then the position to continue after (null on the first page), then dates. */
  sql: string;
  after: z.ZodType<unknown[]>;
  /** Number of position values. */
  keys: number;
  dates?: boolean;
}
const byId = { after: z.tuple([z.uuid()]) as z.ZodType<unknown[]>, keys: 1 };

const RESOURCES: Record<ApiScope, Resource> = {
  students: {
    ...byId,
    module: "students",
    sql: `select sp.person_id as id, p.display_name as name, p.local_name, sp.student_number as number, sp.status,
                 json_build_object('id', c.id, 'name', c.name) as campus,
                 coalesce((select json_agg(json_build_object('id', s.id, 'name', s.name) order by s.name, s.id) from enrollments e join sections s on s.id=e.section_id
                            where e.person_id=sp.person_id and e.start_date <= $1 and (e.end_date is null or e.end_date >= $1)), '[]') as classes,
                 json_build_array(sp.person_id) as _after
            from student_profiles sp join people p on p.id=sp.person_id join campuses c on c.id=sp.campus_id
           where $1::date is not null and ($3::uuid is null or sp.person_id > $3) order by sp.person_id limit $2`,
  },
  employees: {
    ...byId,
    module: "employees",
    sql: `select ep.person_id as id, p.display_name as name, p.local_name, ep.employee_number as number, ep.status,
                 coalesce((select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name, c.id) from employee_campuses ec join campuses c on c.id=ec.campus_id
                            where ec.person_id=ep.person_id), '[]') as campuses,
                 json_build_array(ep.person_id) as _after
            from employee_profiles ep join people p on p.id=ep.person_id
           where $1::date is not null and ($3::uuid is null or ep.person_id > $3) order by ep.person_id limit $2`,
  },
  classes: {
    ...byId,
    module: "academics",
    sql: `select s.id, s.name, s.kind, case when s.archived_at is null then 'active' else 'archived' end as status,
                 case when co.id is null then null else json_build_object('id', co.id, 'code', co.code, 'name', co.name) end as course,
                 json_build_object('id', c.id, 'name', c.name) as campus,
                 json_build_array(s.id) as _after
            from sections s join campuses c on c.id=s.campus_id left join courses co on co.id=s.course_id
           where $1::date is not null and ($3::uuid is null or s.id > $3) order by s.id limit $2`,
  },
  enrollments: {
    ...byId,
    module: "academics",
    sql: `select e.id, e.person_id as student_id, json_build_object('id', s.id, 'name', s.name) as class, e.status,
                 json_build_array(e.id) as _after
            from enrollments e join sections s on s.id=e.section_id
           where $1::date is not null and ($3::uuid is null or e.id > $3) order by e.id limit $2`,
  },
  attendance: {
    module: "attendance",
    after: z.tuple([z.string().refine(isRealDate), z.uuid()]) as z.ZodType<unknown[]>,
    keys: 2,
    dates: true,
    // Only submitted registers: a draft is not a record yet.
    sql: `select ae.id, cs.date, ae.status, ae.person_id as student_id, json_build_object('id', s.id, 'name', s.name) as class, cs.id as session_id,
                 json_build_array(cs.date, ae.id) as _after
            from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id and ar.status='submitted'
            join class_sessions cs on cs.id=ar.session_id join sections s on s.id=cs.section_id
           where $1::date is not null and ae.status is not null and ($3::date is null or (cs.date, ae.id) > ($3::date, $4::uuid))
             and ($5::date is null or cs.date >= $5) and ($6::date is null or cs.date <= $6)
           order by cs.date, ae.id limit $2`,
  },
};

const isResource = (s: string): s is ApiScope => (API_SCOPES as readonly string[]).includes(s);

/** Cursors are opaque to callers. They carry a position only, and nothing in them is trusted. */
const encodeCursor = (resource: ApiScope, after: unknown[]) => Buffer.from(JSON.stringify([resource, ...after])).toString("base64url");
function decodeCursor(resource: ApiScope, raw: string): unknown[] {
  try {
    const [r, ...after] = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown[];
    if (r === resource) return RESOURCES[resource].after.parse(after);
  } catch {
    /* refused below */
  }
  throw new ApiError(400, "invalid_cursor", "The cursor is not valid for this resource. Start again without a cursor.");
}

function readQuery(resource: ApiScope, q: URLSearchParams) {
  const allowed = ["limit", "cursor", ...(RESOURCES[resource].dates ? ["from", "to"] : [])];
  for (const k of new Set(q.keys())) {
    // The name is not repeated: someone may have put a key here by mistake.
    if (!allowed.includes(k)) throw badParameter(`Unknown parameter. This resource accepts: ${allowed.join(", ")}.`);
    if (q.getAll(k).length > 1) throw badParameter(`Give "${k}" only once.`);
  }
  const rawLimit = q.get("limit");
  const limit = rawLimit === null ? DEFAULT_PAGE : /^\d{1,4}$/.test(rawLimit) ? Number(rawLimit) : 0;
  if (limit < 1 || limit > MAX_PAGE) throw badParameter(`"limit" must be a whole number from 1 to ${MAX_PAGE}.`);
  const from = q.get("from");
  const to = q.get("to");
  for (const [k, v] of [["from", from], ["to", to]] as const) if (v !== null && !isRealDate(v)) throw badParameter(`"${k}" must be a date like 2026-09-01.`);
  if (from && to && from > to) throw badParameter('"from" must not be after "to".');
  const cursor = q.get("cursor");
  return { limit, from, to, after: cursor === null ? null : decodeCursor(resource, cursor) };
}

// ───────────── Access ─────────────

interface KeyRow {
  id: string;
  institution_id: string;
  scopes: ApiScope[];
  suspended: boolean;
  modules: Partial<Record<ModuleKey, boolean>>;
  today: string;
}

/** Missing, malformed, unknown, expired and revoked keys all end here in the same way. */
async function findKey(authorization: string | null): Promise<KeyRow | null> {
  const key = /^Bearer +(tdk_[A-Za-z0-9_-]{43})$/i.exec(authorization ?? "")?.[1];
  if (!key) return null;
  const rows = await systemQuery<KeyRow>(
    `select k.id, k.institution_id, k.scopes, i.status <> 'active' as suspended, i.modules, (now() at time zone i.timezone)::date as today
       from api_keys k join institutions i on i.id=k.institution_id
      where k.key_hash=$1 and k.revoked_at is null and k.expires_on >= (now() at time zone i.timezone)::date`,
    [hashToken(key)],
  );
  return rows[0] ?? null;
}

async function limited(key: string, max: number, seconds: number) {
  try {
    await rateLimit(key, max, seconds);
  } catch (e) {
    if (e instanceof AppError && e.code === "rate_limited")
      throw new ApiError(429, "rate_limited", "Too many requests. Wait and try again.", { "Retry-After": String(seconds) });
    throw e;
  }
}

async function read(req: Request, resource: string): Promise<unknown> {
  const key = await findKey(req.headers.get("authorization"));
  if (!key) {
    // Counted for refused requests only, so a wrong key can't lock out others behind the same address.
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 64) || "local";
    await limited(`api-refused:${ip}`, BAD_KEY_LIMIT, 600);
    throw new ApiError(401, "unauthorized", "Send a valid API key in the Authorization header: Bearer <key>.", { "WWW-Authenticate": "Bearer" });
  }
  await limited(`api-key:${key.id}`, KEY_LIMIT, 60);
  if (key.suspended) throw new ApiError(403, "institution_suspended", "This institution's workspace is suspended.");
  if (!isResource(resource)) throw new ApiError(404, "unknown_resource", `Unknown resource. Available: ${API_SCOPES.join(", ")}.`);
  const def = RESOURCES[resource];
  if (key.modules.integrations === false) throw new ApiError(403, "module_off", "Integrations are switched off for this institution.");
  const result = await tenantTx({ institutionId: key.institution_id, userId: null }, async (tx) => {
    // Reading goes on when the plan has ended and the workspace is read-only.
    const plan = await loadPlanState(tx, key.institution_id);
    if (!planIncludes(plan.modules, "integrations")) throw new ApiError(403, "module_not_in_plan", "Integrations are not part of this institution's TamDan plan.");
    if (!key.scopes.includes(resource)) throw new ApiError(403, "missing_scope", `This key may not read ${resource}.`);
    if (key.modules[def.module] === false) throw new ApiError(403, "module_off", `The module for ${resource} is switched off for this institution.`);
    const q = readQuery(resource, new URL(req.url).searchParams);
    const params = [key.today, q.limit + 1, ...(q.after ?? Array<null>(def.keys).fill(null)), ...(def.dates ? [q.from, q.to] : [])];
    const rows = await many<Row>(tx, def.sql, params);
    const page = rows.slice(0, q.limit);
    return {
      data: page.map(({ _after, ...fields }) => (void _after, fields)),
      next_cursor: rows.length > q.limit ? encodeCursor(resource, page[page.length - 1]._after) : null,
    };
  });
  // Who read how much, for the owner. Written before anything is handed out.
  await systemQuery(
    `with used as (update api_keys set last_used_at=now() where id=$2)
     insert into api_key_usage (institution_id, key_id, day, resource, requests, records) values ($1,$2,$3,$4,1,$5)
     on conflict (institution_id, key_id, day, resource) do update set requests = api_key_usage.requests + 1, records = api_key_usage.records + excluded.records`,
    [key.institution_id, key.id, key.today, resource, result.data.length],
  );
  return result;
}

/** GET /api/v1/:resource */
export async function apiResponse(req: Request, resource: string): Promise<Response> {
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
  try {
    return json(200, await read(req, resource));
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, { error: { code: e.code, message: e.message } }, e.headers);
    console.error("[api] unexpected error:", (e as Error)?.name);
    return json(500, { error: { code: "internal", message: "Something went wrong. Try again later." } });
  }
}
