// Events: draft → published → cancelled, with optional registration, a waiting list and attendance.
// - Readers see an event only when they are in its audience, or when a manager registered them (or
//   their linked learner). Everything else is "not found". Drafts are visible to managers only.
// - A campus-limited manager manages an event when it belongs to one of their campuses AND it
//   addresses nobody outside them; other events are just events to them.
// - Registering, cancelling and changing the capacity all lock the event row first, so places can't
//   be oversold and the waiting list keeps its order.
// - Readers learn the number of free places and their own state, never who else registered.
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, invalid, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, type WorkspaceCtx } from "../access/context";
import { hhmm, isIsoDate, nowTimeInTz } from "@/lib/dates";
import { toCsv } from "@/lib/csv";
import type { Role } from "@/lib/permissions";
import { applyAudienceScope, audienceSchema, audienceUserIds, type Audience } from "./announcements";
import { audit } from "./audit";
import { notifyUsers } from "./messaging-core";
import { servicePerson } from "./service-people";

export const EVENTS_PAGE = 50;
export const EVENT_VIEWS = ["upcoming", "past", "drafts", "cancelled"] as const;
export type EventView = (typeof EVENT_VIEWS)[number];
export type EventStatus = "draft" | "published" | "cancelled";
export type RegistrationStatus = "registered" | "waitlisted" | "cancelled";

const uuid = z.string().uuid("v.invalid");
const isUuid = (s: unknown): s is string => uuid.safeParse(s).success;

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

interface EventRow {
  id: string;
  campus_id: string | null;
  campus_name: string | null;
  title: string;
  description: string | null;
  location: string | null;
  start_date: string;
  start_time: string | null;
  end_date: string;
  end_time: string | null;
  audience: Audience;
  registration: "none" | "open";
  registration_closes_on: string | null;
  capacity: number | null;
  status: EventStatus;
  cancel_reason: string | null;
  version: number;
  published_at: Date | null;
  managed: boolean;
}

// ───────────── Who may see and manage ─────────────

/** Campus scope for managing: null = every campus, [] = manages nothing. */
const manageScope = (ctx: WorkspaceCtx): string[] | null => (can(ctx, "events.manage") ? campusScope(ctx, "events.manage") : []);

/** `p` is the parameter that holds manageScope(). Alias `e` is the event. */
const managedSql = (p: string) => `(${p}::uuid[] is null or (e.campus_id = any(${p}::uuid[]) and case
    when jsonb_array_length(coalesce(e.audience->'sectionIds', '[]'::jsonb)) > 0
      then not exists (select 1 from jsonb_array_elements_text(e.audience->'sectionIds') as x(v)
                        where not exists (select 1 from sections s where s.id::text = x.v and s.campus_id = any(${p}::uuid[])))
    else jsonb_array_length(coalesce(e.audience->'campusIds', '[]'::jsonb)) > 0
      and not exists (select 1 from jsonb_array_elements_text(e.audience->'campusIds') as x(v) where not x.v = any((${p}::uuid[])::text[]))
  end))`;

const eventSql = (scopeParam: string) => `
  select e.id, e.campus_id, c.name as campus_name, e.title, e.description, e.location, e.start_date, e.start_time, e.end_date, e.end_time,
         e.audience, e.registration, e.registration_closes_on, e.capacity, e.status, e.cancel_reason, e.version, e.published_at,
         ${managedSql(scopeParam)} as managed
    from events e left join campuses c on c.id=e.campus_id`;

async function loadEvent(tx: Queryable, ctx: WorkspaceCtx, id: unknown, lock = false): Promise<EventRow> {
  if (!isUuid(id)) throw notFound();
  const e = await one<EventRow>(tx, `${eventSql("$2")} where e.id=$1 ${lock ? "for update of e" : ""}`, [id, manageScope(ctx)]);
  if (!e) throw notFound();
  return e;
}

/** An event this manager manages, or "not found". */
async function managedEvent(tx: Queryable, ctx: WorkspaceCtx, id: unknown, lock = false): Promise<EventRow> {
  const e = await loadEvent(tx, ctx, id, lock);
  if (!e.managed) throw notFound();
  return e;
}

function assertManager(ctx: WorkspaceCtx) {
  assertModule(ctx, "events");
  assertCan(ctx, "events.manage");
}

const aud = (a: Audience): Audience => ({ campusIds: a?.campusIds ?? [], sectionIds: a?.sectionIds ?? [], roles: a?.roles ?? [] });

/** The caller and the linked learners they may act for. */
const ownPeople = (ctx: WorkspaceCtx): string[] => [ctx.personId, ...ctx.guardianOf.filter((g) => g.canViewAnnouncements).map((g) => g.studentPersonId)];

async function inAudience(tx: Queryable, ctx: WorkspaceCtx, a: Audience): Promise<boolean> {
  return (await audienceUserIds(tx, aud(a), ctx.today, ctx.user.id)).length > 0;
}

async function hasOwnRegistration(tx: Queryable, ctx: WorkspaceCtx, eventId: string): Promise<boolean> {
  return !!(await one(tx, "select 1 from event_registrations where event_id=$1 and person_id = any($2::uuid[]) and status <> 'cancelled' limit 1", [eventId, ownPeople(ctx)]));
}

/** Is a linked learner one of the people this event is for? They may not have an account. */
async function learnerInAudience(tx: Queryable, ctx: WorkspaceCtx, a: Audience, personId: string): Promise<boolean> {
  const x = aud(a);
  if (x.roles.length && !x.roles.some((r) => r === "student" || r === "guardian")) return false;
  return !!(await one(
    tx,
    `select 1 from student_profiles sp where sp.person_id=$1 and sp.status='active' and case
        when cardinality($2::uuid[]) > 0 then exists (select 1 from enrollments en where en.person_id=sp.person_id and en.section_id = any($2::uuid[])
                                                         and en.start_date <= $4 and (en.end_date is null or en.end_date >= $4))
        when cardinality($3::uuid[]) > 0 then sp.campus_id = any($3::uuid[])
        else true end`,
    [personId, x.sectionIds, x.campusIds, ctx.today],
  ));
}

/** Accounts to tell about something that concerns these people: their own, and linked guardians who may see announcements. */
async function followers(tx: Queryable, ctx: WorkspaceCtx, personIds: string[]): Promise<string[]> {
  if (!personIds.length) return [];
  const rows = await many<{ user_id: string }>(
    tx,
    `select m.user_id from memberships m where m.status='active' and m.person_id = any($1::uuid[])
     union
     select m.user_id from guardian_links gl
       join people p on p.id=gl.student_person_id
       join memberships m on m.person_id=gl.guardian_person_id and m.status='active'
      where gl.student_person_id = any($1::uuid[]) and gl.revoked_at is null and gl.verified_at is not null and gl.can_view_announcements
        and (gl.expires_at is null or gl.expires_at > now())
        and (p.birth_date is null or p.birth_date > ($2::date - interval '18 years') or gl.student_authorized_at is not null)
        and exists (select 1 from role_grants g where g.membership_id=m.id and g.role='guardian' and g.revoked_at is null)`,
    [personIds, ctx.today],
  );
  return rows.map((r) => r.user_id);
}

// ───────────── Time ─────────────

type When = Pick<EventRow, "start_date" | "start_time" | "end_date">;
/** Without a start time an event starts at the beginning of its first day (institution time zone). */
const hasStarted = (ctx: WorkspaceCtx, e: When) =>
  ctx.today > e.start_date || (ctx.today === e.start_date && (!e.start_time || nowTimeInTz(ctx.institution.timezone) >= hhmm(e.start_time)));
const isOver = (ctx: WorkspaceCtx, e: When) => ctx.today > e.end_date;

const noticeParams = (e: { title: string; start_date: string; start_time: string | null }) => ({
  title: e.title,
  when: [e.start_date, hhmm(e.start_time)].filter(Boolean).join(" "),
});

// ───────────── Saving ─────────────

const optText = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : (v ?? null)), z.string().max(max, "v.invalid").nullable());
const optDate = z.preprocess((v) => v || null, z.string().refine(isIsoDate, "v.date").nullable());
const optTime = z.preprocess((v) => (v ? String(v).slice(0, 5) : null), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "v.invalid").nullable());

const eventSchema = z.object({
  title: z.string({ error: "v.required" }).trim().min(1, "v.required").max(160, "v.invalid"),
  description: optText(5000),
  location: optText(200),
  campusId: z.preprocess((v) => v || null, uuid.nullable()),
  startDate: z.string({ error: "v.required" }).min(1, "v.required").refine(isIsoDate, "v.date"),
  startTime: optTime,
  endDate: optDate,
  endTime: optTime,
  audience: audienceSchema,
  registration: z.enum(["none", "open"]).default("none"),
  capacity: z.preprocess(
    (v) => (v === "" || v == null ? null : Number(v)),
    z.number({ error: "v.invalid" }).int("v.invalid").min(1, "v.invalid").max(100_000, "v.invalid").nullable(),
  ),
  closesOn: optDate,
});

interface Fields {
  title: string;
  description: string | null;
  location: string | null;
  campus_id: string | null;
  start_date: string;
  start_time: string | null;
  end_date: string;
  end_time: string | null;
  audience: Audience;
  registration: "none" | "open";
  registration_closes_on: string | null;
  capacity: number | null;
}
const FIELDS = [
  "title",
  "description",
  "location",
  "campus_id",
  "start_date",
  "start_time",
  "end_date",
  "end_time",
  "audience",
  "registration",
  "registration_closes_on",
  "capacity",
] as const;
/** A change to one of these is announced when the event is already published. */
const ANNOUNCED: readonly string[] = ["campus_id", "location", "start_date", "start_time", "end_date", "end_time"];

const canonical = (k: keyof Fields, v: unknown): string => {
  if (k === "start_time" || k === "end_time") return hhmm(v as string | null);
  if (k === "audience") {
    const a = aud(v as Audience);
    return JSON.stringify([[...a.campusIds].sort(), [...a.sectionIds].sort(), [...a.roles].sort()]);
  }
  return v == null ? "" : String(v);
};
const changedFields = (stored: Fields, next: Fields) => FIELDS.filter((k) => canonical(k, stored[k]) !== canonical(k, next[k]));

/** The audience as it applies to this manager. Ids from elsewhere are refused, not ignored. */
async function settleAudience(tx: Queryable, ctx: WorkspaceCtx, a: Audience): Promise<Audience> {
  const x: Audience = { campusIds: [...new Set(a.campusIds)], sectionIds: [...new Set(a.sectionIds)], roles: [...new Set(a.roles)] };
  if (x.campusIds.length) {
    const n = await one<{ n: number }>(tx, "select count(*)::int as n from campuses where id = any($1::uuid[])", [x.campusIds]);
    if (n!.n !== x.campusIds.length) throw invalid({ audience: "v.invalid" });
  }
  return applyAudienceScope(tx, ctx, x, "events.manage");
}

/** Validate the form and settle campus and audience for this manager. */
async function checkFields(tx: Queryable, ctx: WorkspaceCtx, input: unknown, current: EventRow | null): Promise<Fields> {
  const d = parse(eventSchema, input);
  const endDate = d.endDate ?? d.startDate;
  if (endDate < d.startDate) throw invalid({ endDate: "v.dateOrder" });
  if (d.endTime && !d.startTime) throw invalid({ startTime: "events.error.startTimeFirst" });
  if (endDate === d.startDate && d.startTime && d.endTime && d.endTime < d.startTime) throw invalid({ endTime: "v.timeOrder" });
  const open = d.registration === "open";
  if (open && d.closesOn && d.closesOn > d.startDate) throw invalid({ closesOn: "events.error.closesAfterStart" });
  const scope = campusScope(ctx, "events.manage");
  if (!d.campusId && scope) throw invalid({ campusId: "events.error.campusRequired" });
  if (d.campusId) {
    const ok = await one(tx, "select 1 from campuses where id=$1 and (archived_at is null or id=$2) and ($3::uuid[] is null or id = any($3::uuid[]))", [
      d.campusId,
      current?.campus_id ?? null,
      scope,
    ]);
    if (!ok) throw invalid({ campusId: "v.invalid" });
  }
  return {
    title: d.title,
    description: d.description,
    location: d.location,
    campus_id: d.campusId,
    start_date: d.startDate,
    start_time: d.startTime,
    end_date: endDate,
    end_time: d.endTime,
    audience: await settleAudience(tx, ctx, d.audience),
    registration: d.registration,
    registration_closes_on: open ? d.closesOn : null,
    capacity: open ? d.capacity : null,
  };
}

const values = (f: Fields) => [
  f.title,
  f.description,
  f.location,
  f.campus_id,
  f.start_date,
  f.start_time,
  f.end_date,
  f.end_time,
  JSON.stringify(f.audience),
  f.registration,
  f.registration_closes_on,
  f.capacity,
];

/**
 * Save a new draft. `requestKey` (a UUID made once per opened form) becomes the event's id, so a
 * repeated save returns the first draft; the same key with other content is a conflict.
 */
export async function createEvent(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertManager(ctx);
  const { requestKey } = parse(z.object({ requestKey: uuid }), input);
  return ctxTx(ctx, async (tx) => {
    const f = await checkFields(tx, ctx, input, null);
    const made = await one<{ id: string }>(
      tx,
      `insert into events (title, description, location, campus_id, start_date, start_time, end_date, end_time, audience, registration, registration_closes_on, capacity, id, institution_id, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (id) do nothing returning id`,
      [...values(f), requestKey, ctx.institution.id, ctx.user.id],
    );
    if (made) {
      await audit(tx, ctx.institution.id, "event.created", "event", made.id, {});
      return { id: made.id };
    }
    const prior = await one<Fields & { created_by: string }>(tx, "select * from events where id=$1", [requestKey]);
    if (!prior || prior.created_by !== ctx.user.id || changedFields(prior, f).length) throw conflict("events.error.keyReused");
    return { id: requestKey };
  });
}

/** Who hears about a change: those registered or waiting when registration is on, otherwise the audience. */
async function concerned(tx: Queryable, ctx: WorkspaceCtx, e: EventRow): Promise<string[]> {
  if (e.registration === "none") return audienceUserIds(tx, aud(e.audience), ctx.today);
  const people = await many<{ person_id: string }>(tx, "select person_id from event_registrations where event_id=$1 and status <> 'cancelled'", [e.id]);
  return followers(
    tx,
    ctx,
    people.map((p) => p.person_id),
  );
}

/** Change a draft or a published event. People are told once per change of date, time or place. */
export async function updateEvent(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; version: number; notified: number; promoted: number }> {
  assertManager(ctx);
  const { eventId, version } = parse(z.object({ eventId: uuid, version: z.coerce.number().int() }), input);
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, eventId, true);
    if (e.status === "cancelled") throw conflict("events.error.cancelled");
    if (e.status === "published" && isOver(ctx, e)) throw conflict("events.error.over");
    const f = await checkFields(tx, ctx, input, e);
    const changed = changedFields(e, f);
    // Nothing to do, also when an earlier attempt was saved but its answer was lost.
    if (!changed.length) return { id: e.id, version: e.version, notified: 0, promoted: 0 };
    if (version !== e.version) throw conflict("events.error.changedElsewhere");
    if (e.status === "published") {
      if (f.end_date < ctx.today) throw invalid({ [f.end_date === f.start_date ? "startDate" : "endDate"]: "events.error.inThePast" });
      const n = (await one<{ registered: number; active: number; marked: number }>(
        tx,
        `select count(*) filter (where status='registered')::int as registered, count(*) filter (where status <> 'cancelled')::int as active, count(attended)::int as marked
           from event_registrations where event_id=$1`,
        [e.id],
      ))!;
      if (f.registration === "none" && n.active) throw invalid({ registration: "events.error.hasRegistrations" }, "events.error.hasRegistrations");
      if (f.capacity !== null && f.capacity < n.registered) throw invalid({ capacity: "events.error.capacityBelow" }, "events.error.capacityBelow");
      if (n.marked && f.start_date > ctx.today) throw invalid({ startDate: "events.error.attendanceRecorded" }, "events.error.attendanceRecorded");
    }
    await tx.query(
      `update events set title=$1, description=$2, location=$3, campus_id=$4, start_date=$5, start_time=$6, end_date=$7, end_time=$8, audience=$9, registration=$10,
              registration_closes_on=$11, capacity=$12, version=version+1, updated_at=now() where id=$13`,
      [...values(f), e.id],
    );
    const next: EventRow = { ...e, ...f, version: e.version + 1 };
    await audit(tx, ctx.institution.id, "event.updated", "event", e.id, { fields: changed, version: next.version });
    let notified = 0;
    let promoted = 0;
    if (e.status === "published") {
      if (changed.some((k) => ANNOUNCED.includes(k)))
        notified = await notifyUsers(tx, ctx, {
          userIds: await concerned(tx, ctx, next),
          template: "events.notice.changed",
          params: noticeParams(next),
          linkPath: `/events/${e.id}`,
          dedupeKey: `event-changed-${e.id}-v${next.version}`,
        });
      promoted = await promote(tx, ctx, next);
    }
    return { id: e.id, version: next.version, notified, promoted };
  });
}

/** Publish a draft and tell its audience once. Publishing again changes nothing. */
export async function publishEvent(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; recipients: number }> {
  assertManager(ctx);
  const d = parse(z.object({ eventId: uuid, version: z.coerce.number().int() }), input);
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, d.eventId, true);
    if (e.status === "cancelled") throw conflict("events.error.cancelled");
    const userIds = await audienceUserIds(tx, aud(e.audience), ctx.today);
    if (e.status === "published") return { id: e.id, recipients: userIds.length };
    if (d.version !== e.version) throw conflict("events.error.changedElsewhere");
    if (isOver(ctx, e)) throw conflict("events.error.publishPast");
    await tx.query("update events set status='published', published_at=now(), version=version+1, updated_at=now() where id=$1", [e.id]);
    await notifyUsers(tx, ctx, { userIds, template: "events.notice.published", params: noticeParams(e), linkPath: `/events/${e.id}`, dedupeKey: `event-published-${e.id}` });
    await audit(tx, ctx.institution.id, "event.published", "event", e.id, { recipients: userIds.length });
    return { id: e.id, recipients: userIds.length };
  });
}

/** Cancel with a reason. A published event stays visible as cancelled; a draft is only put away. */
export async function cancelEvent(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; notified: number }> {
  assertManager(ctx);
  const d = parse(z.object({ eventId: uuid, reason: z.string({ error: "v.required" }).trim().min(1, "v.required").max(500, "v.invalid") }), input);
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, d.eventId, true);
    if (e.status === "cancelled") {
      if (e.cancel_reason !== d.reason) throw conflict("events.error.cancelled");
      return { id: e.id, notified: 0 };
    }
    if (e.status === "published" && isOver(ctx, e)) throw conflict("events.error.over");
    await tx.query("update events set status='cancelled', cancel_reason=$2, version=version+1, updated_at=now() where id=$1", [e.id, d.reason]);
    const notified =
      e.status === "published"
        ? await notifyUsers(tx, ctx, {
            userIds: await concerned(tx, ctx, e),
            template: "events.notice.cancelled",
            params: noticeParams(e),
            linkPath: `/events/${e.id}`,
            dedupeKey: `event-cancelled-${e.id}`,
          })
        : 0;
    await audit(tx, ctx.institution.id, "event.cancelled", "event", e.id, { was: e.status, notified });
    return { id: e.id, notified };
  });
}

// ───────────── Audience choices ─────────────

/** Campuses and current classes this manager may address. */
export async function eventAudienceOptions(ctx: WorkspaceCtx) {
  assertManager(ctx);
  const scope = campusScope(ctx, "events.manage");
  return ctxTx(ctx, async (tx) => ({
    wholeInstitution: scope === null,
    campuses: await many<{ id: string; name: string }>(
      tx,
      "select id, name from campuses where archived_at is null and ($1::uuid[] is null or id = any($1::uuid[])) order by is_default desc, name",
      [scope],
    ),
    sections: await many<{ id: string; name: string; course_name: string | null; campus_name: string }>(
      tx,
      `select s.id, s.name, co.name as course_name, c.name as campus_name from sections s join campuses c on c.id=s.campus_id left join courses co on co.id=s.course_id
        where s.archived_at is null and (s.end_date is null or s.end_date >= $2) and ($1::uuid[] is null or s.campus_id = any($1::uuid[])) order by s.name`,
      [scope, ctx.today],
    ),
  }));
}

/** How many accounts an audience reaches today, before anything is published. */
export async function previewEventAudience(ctx: WorkspaceCtx, input: unknown): Promise<{ count: number }> {
  assertManager(ctx);
  const a = parse(audienceSchema, input);
  return ctxTx(ctx, async (tx) => ({ count: (await audienceUserIds(tx, await settleAudience(tx, ctx, a), ctx.today)).length }));
}

// ───────────── Registration ─────────────

export type Placed = { status: "registered" | "waitlisted"; already: boolean };

async function registeredCount(tx: Queryable, eventId: string): Promise<number> {
  return (await one<{ n: number }>(tx, "select count(*)::int as n from event_registrations where event_id=$1 and status='registered'", [eventId]))!.n;
}

/**
 * Give free places to the first people waiting who still study or work here, and tell them (and a
 * learner's guardians). The caller holds the lock on the event row.
 */
async function promote(tx: Queryable, ctx: WorkspaceCtx, e: EventRow): Promise<number> {
  if (e.status !== "published" || e.registration !== "open" || isOver(ctx, e)) return 0;
  const free = e.capacity === null ? null : e.capacity - (await registeredCount(tx, e.id));
  if (free !== null && free <= 0) return 0;
  const up = await many<{ id: string; person_id: string; queued: string }>(
    tx,
    `update event_registrations set status='registered', updated_at=now()
      where id in (select r.id from event_registrations r where r.event_id=$1 and r.status='waitlisted'
                      and (exists (select 1 from student_profiles sp where sp.person_id=r.person_id and sp.status='active')
                        or exists (select 1 from employee_profiles ep where ep.person_id=r.person_id and (ep.status='active' or ep.end_date >= $3)))
                    order by r.queued_at, r.id limit $2)
      returning id, person_id, extract(epoch from queued_at)::text as queued`,
    [e.id, free, ctx.today],
  );
  for (const r of up)
    await notifyUsers(tx, ctx, {
      userIds: await followers(tx, ctx, [r.person_id]),
      template: "events.notice.place",
      params: noticeParams(e),
      linkPath: `/events/${e.id}`,
      dedupeKey: `event-place-${r.id}-${r.queued}`,
    });
  return up.length;
}

/** The caller holds the lock on the event row and has checked who may register whom. */
async function place(tx: Queryable, ctx: WorkspaceCtx, e: EventRow, personId: string, byManager: boolean): Promise<Placed> {
  const prior = await one<{ status: RegistrationStatus }>(tx, "select status from event_registrations where event_id=$1 and person_id=$2", [e.id, personId]);
  if (prior && prior.status !== "cancelled") return { status: prior.status, already: true };
  if (e.status !== "published") throw conflict(e.status === "cancelled" ? "events.error.cancelled" : "events.error.notPublished");
  if (e.registration !== "open") throw conflict("events.error.noRegistration");
  if (isOver(ctx, e)) throw conflict("events.error.over");
  const started = hasStarted(ctx, e);
  if (!byManager) {
    if (started) throw conflict("events.error.started");
    if (e.registration_closes_on && ctx.today > e.registration_closes_on) throw conflict("events.error.registrationClosed");
  }
  await promote(tx, ctx, e); // nobody overtakes someone who is already waiting
  const full = e.capacity !== null && (await registeredCount(tx, e.id)) >= e.capacity;
  if (full && started) throw conflict("events.error.full"); // a waiting list makes no sense at the door
  const status = full ? "waitlisted" : "registered";
  await tx.query(
    `insert into event_registrations (institution_id, event_id, person_id, status, registered_by) values ($1,$2,$3,$4,$5)
     on conflict (institution_id, event_id, person_id) do update
        set status=excluded.status, queued_at=clock_timestamp(), attended=null, attendance_marked_by=null, attendance_marked_at=null,
            registered_by=excluded.registered_by, cancelled_by=null, updated_at=now()`,
    [ctx.institution.id, e.id, personId, status, ctx.user.id],
  );
  await audit(tx, ctx.institution.id, "event.registered", "event", e.id, { personId, status, byManager });
  return { status, already: false };
}

const ownSchema = z.object({ eventId: uuid, personId: z.preprocess((v) => v || undefined, uuid.optional()) });

/** The caller, or a linked learner whose announcements they may see. Anyone else is "not found". */
function ownPerson(ctx: WorkspaceCtx, personId: string | undefined): string {
  const id = personId ?? ctx.personId;
  if (!ownPeople(ctx).includes(id)) throw notFound();
  return id;
}

/** Register yourself (learner or employee) or a linked learner. A full event puts you on the waiting list. */
export async function registerForEvent(ctx: WorkspaceCtx, input: unknown): Promise<Placed> {
  assertModule(ctx, "events");
  const d = parse(ownSchema, input);
  const personId = ownPerson(ctx, d.personId);
  return ctxTx(ctx, async (tx) => {
    const e = await loadEvent(tx, ctx, d.eventId, true);
    if (!e.published_at) throw notFound();
    const invited = await inAudience(tx, ctx, e.audience);
    if (!invited && !(await hasOwnRegistration(tx, ctx, e.id))) throw notFound();
    const prior = await one<{ status: Placed["status"] }>(tx, "select status from event_registrations where event_id=$1 and person_id=$2 and status <> 'cancelled'", [e.id, personId]);
    if (prior) return { status: prior.status, already: true };
    if (personId === ctx.personId) {
      if (!ctx.isStudent && !ctx.isEmployee) throw conflict("events.error.noRecord");
      if (!invited) throw conflict("events.error.notInvited");
    } else if (!invited || !(await learnerInAudience(tx, ctx, e.audience, personId))) throw conflict("events.error.learnerNotInvited");
    return place(tx, ctx, e, personId, false);
  });
}

/** A manager registers a learner or employee. Allowed after the closing date and at the door, never above the capacity. */
export async function registerPerson(ctx: WorkspaceCtx, input: unknown): Promise<Placed> {
  assertManager(ctx);
  const d = parse(z.object({ eventId: uuid, personId: z.string({ error: "v.required" }).min(1, "v.required").uuid("v.invalid") }), input);
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, d.eventId, true);
    const p = await servicePerson(tx, ctx, "events.manage", d.personId, ["learner", "employee"]);
    return place(tx, ctx, e, p.person_id, true);
  });
}

type RegKey = { id: string; person_id: string; status: RegistrationStatus };

async function withdraw(tx: Queryable, ctx: WorkspaceCtx, e: EventRow, r: RegKey): Promise<{ promoted: number }> {
  if (r.status === "cancelled") return { promoted: 0 };
  if (e.status !== "published") throw conflict("events.error.cancelled");
  if (hasStarted(ctx, e)) throw conflict("events.error.startedCancel");
  await tx.query(
    "update event_registrations set status='cancelled', attended=null, attendance_marked_by=null, attendance_marked_at=null, cancelled_by=$2, updated_at=now() where id=$1",
    [r.id, ctx.user.id],
  );
  await audit(tx, ctx.institution.id, "event.registration_cancelled", "event", e.id, { personId: r.person_id, was: r.status });
  return { promoted: await promote(tx, ctx, e) };
}

/** Give up your own place, or a linked learner's, until the event starts. */
export async function cancelRegistration(ctx: WorkspaceCtx, input: unknown): Promise<{ promoted: number }> {
  assertModule(ctx, "events");
  const d = parse(ownSchema, input);
  const personId = ownPerson(ctx, d.personId);
  return ctxTx(ctx, async (tx) => {
    const e = await loadEvent(tx, ctx, d.eventId, true);
    const r = await one<RegKey>(tx, "select id, person_id, status from event_registrations where event_id=$1 and person_id=$2", [e.id, personId]);
    if (!r) throw notFound();
    return withdraw(tx, ctx, e, r);
  });
}

/** A manager cancels someone's registration, until the event starts. */
export async function cancelRegistrationFor(ctx: WorkspaceCtx, input: unknown): Promise<{ promoted: number }> {
  assertManager(ctx);
  const d = parse(z.object({ eventId: uuid, registrationId: uuid }), input);
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, d.eventId, true);
    const r = await one<RegKey>(tx, "select id, person_id, status from event_registrations where event_id=$1 and id=$2", [e.id, d.registrationId]);
    if (!r) throw notFound();
    return withdraw(tx, ctx, e, r);
  });
}

// ───────────── Attendance ─────────────

const marksSchema = z.object({
  eventId: uuid,
  marks: z
    .array(z.object({ registrationId: uuid, attended: z.boolean().nullable() }))
    .min(1, "v.required")
    .max(200, "v.invalid"),
});

/** Record who came, from the first day of the event on. null puts someone back to "not recorded". */
export async function markEventAttendance(ctx: WorkspaceCtx, input: unknown): Promise<{ changed: number }> {
  assertManager(ctx);
  const d = parse(marksSchema, input);
  const marks = [...new Map(d.marks.map((m) => [m.registrationId, m.attended])).entries()].map(([id, attended]) => ({ id, attended }));
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, d.eventId, true);
    if (e.status !== "published") throw conflict(e.status === "cancelled" ? "events.error.cancelled" : "events.error.notPublished");
    if (ctx.today < e.start_date) throw conflict("events.error.notStarted");
    const rows = await many<{ status: RegistrationStatus }>(tx, "select status from event_registrations where event_id=$1 and id = any($2::uuid[])", [e.id, marks.map((m) => m.id)]);
    if (rows.length !== marks.length) throw notFound();
    if (rows.some((r) => r.status !== "registered")) throw conflict("events.error.notRegistered");
    const done = await many(
      tx,
      `update event_registrations r set attended=x.attended, attendance_marked_by=case when x.attended is null then null else $3::uuid end,
              attendance_marked_at=case when x.attended is null then null else now() end, updated_at=now()
         from jsonb_to_recordset($2::jsonb) as x(id uuid, attended boolean)
        where r.event_id=$1 and r.id=x.id and r.attended is distinct from x.attended returning r.id`,
      [e.id, JSON.stringify(marks), ctx.user.id],
    );
    if (done.length) await audit(tx, ctx.institution.id, "event.attendance_marked", "event", e.id, { changed: done.length });
    return { changed: done.length };
  });
}

export const PARTICIPANT_FILTERS = ["registered", "unrecorded", "waitlisted", "cancelled"] as const;
export type ParticipantFilter = (typeof PARTICIPANT_FILTERS)[number];

export interface Participant {
  id: string;
  display_name: string;
  local_name: string | null;
  number: string | null;
  kind: "learner" | "employee";
  /** Learners: current classes. Employees: job title. */
  detail: string | null;
  status: RegistrationStatus;
  /** Place on the waiting list. */
  position: number | null;
  attended: boolean | null;
}

const PARTICIPANTS = `
  select r.id, p.display_name, p.local_name, coalesce(sp.student_number, ep.employee_number) as number,
         case when sp.person_id is not null then 'learner' else 'employee' end as kind,
         case when sp.person_id is not null
              then (select string_agg(distinct s.name, ', ') from enrollments en join sections s on s.id=en.section_id
                     where en.person_id=r.person_id and en.start_date <= $2 and (en.end_date is null or en.end_date >= $2))
              else ep.job_title end as detail,
         r.status, r.attended,
         case when r.status='waitlisted' then row_number() over (partition by r.status order by r.queued_at, r.id)::int end as position
    from event_registrations r join people p on p.id=r.person_id
    left join student_profiles sp on sp.person_id=r.person_id left join employee_profiles ep on ep.person_id=r.person_id
   where r.event_id=$1`;

const likeTerm = (q: string | undefined) => `%${(q ?? "").trim().slice(0, 80).replace(/[\\%_]/g, "\\$&")}%`;

/** Everyone who registered: managers of the event only. */
export async function listParticipants(
  ctx: WorkspaceCtx,
  eventId: string,
  f: { filter?: ParticipantFilter; q?: string; page?: number } = {},
): Promise<{ rows: Participant[]; total: number; page: number; pages: number }> {
  assertManager(ctx);
  const filter = f.filter ?? "registered";
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, eventId);
    const where = "where x.status=$3 and ($4::boolean = false or x.attended is null) and (x.display_name ilike $5 or x.local_name ilike $5 or x.number ilike $5)";
    const args = [e.id, ctx.today, filter === "unrecorded" ? "registered" : filter, filter === "unrecorded", likeTerm(f.q)];
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n from (${PARTICIPANTS}) x ${where}`, args))!.n;
    const pages = Math.max(1, Math.ceil(total / EVENTS_PAGE));
    const page = Math.min(Math.max(1, Math.trunc(f.page ?? 1) || 1), pages);
    const rows = await many<Participant>(
      tx,
      `select x.* from (${PARTICIPANTS}) x ${where} order by x.position nulls first, lower(x.display_name), x.id limit ${EVENTS_PAGE} offset $6`,
      [...args, (page - 1) * EVENTS_PAGE],
    );
    return { rows, total, page, pages };
  });
}

export async function participantsCsv(ctx: WorkspaceCtx, eventId: string): Promise<{ filename: string; csv: string }> {
  assertManager(ctx);
  return ctxTx(ctx, async (tx) => {
    const e = await managedEvent(tx, ctx, eventId);
    const rows = await many<Participant>(
      tx,
      `select x.* from (${PARTICIPANTS}) x order by array_position(array['registered','waitlisted','cancelled'], x.status), x.position nulls first, lower(x.display_name), x.id`,
      [e.id, ctx.today],
    );
    await audit(tx, ctx.institution.id, "export.event_participants", "event", e.id, { rows: rows.length });
    const came = (r: Participant) => (r.status !== "registered" ? "" : r.attended === null ? "not_recorded" : r.attended ? "came" : "did_not_come");
    return {
      filename: `event-participants-${ctx.institution.slug}-${e.start_date}.csv`,
      csv: toCsv(
        ["event", "event_date", "number", "name", "local_name", "type", "class_or_job", "registration", "waiting_position", "attendance"],
        rows.map((r) => [e.title, e.start_date, r.number, r.display_name, r.local_name, r.kind, r.detail, r.status, r.position, came(r)]),
      ),
    };
  });
}

// ───────────── Reading ─────────────

export interface EventSummary {
  id: string;
  title: string;
  location: string | null;
  campus_name: string | null;
  start_date: string;
  start_time: string | null;
  end_date: string;
  end_time: string | null;
  status: EventStatus;
  registration: "none" | "open";
  registration_closes_on: string | null;
  /** null = no limit, or no registration. */
  free_places: number | null;
  managed: boolean;
  /** The caller's own registration and their linked learners'. */
  mine: { person_id: string; name: string; status: "registered" | "waitlisted" }[];
}

const summary = (e: EventRow, registered: number, mine: EventSummary["mine"]): EventSummary => ({
  id: e.id,
  title: e.title,
  location: e.location,
  campus_name: e.campus_name,
  start_date: e.start_date,
  start_time: e.start_time,
  end_date: e.end_date,
  end_time: e.end_time,
  status: e.status,
  registration: e.registration,
  registration_closes_on: e.registration_closes_on,
  free_places: e.registration === "open" && e.capacity !== null ? Math.max(0, e.capacity - registered) : null,
  managed: e.managed,
  mine,
});

export async function listEvents(
  ctx: WorkspaceCtx,
  f: { view?: EventView; q?: string; page?: number } = {},
): Promise<{ rows: EventSummary[]; total: number; page: number; pages: number }> {
  assertModule(ctx, "events");
  const view = f.view ?? "upcoming";
  const managersOnly = view === "drafts" || view === "cancelled";
  if (managersOnly && !can(ctx, "events.manage")) return { rows: [], total: 0, page: 1, pages: 1 };
  const where = {
    upcoming: "e.published_at is not null and e.end_date >= $1::date",
    past: "e.published_at is not null and e.end_date < $1::date",
    drafts: "e.status='draft' and $1::date is not null",
    cancelled: "e.status='cancelled' and $1::date is not null",
  }[view];
  const order = view === "past" || view === "cancelled" ? "e.start_date desc, e.start_time desc nulls last, e.id" : "e.start_date, e.start_time nulls first, e.id";
  return ctxTx(ctx, async (tx) => {
    const all = await many<EventRow>(tx, `${eventSql("$2")} where ${where} and (e.title ilike $3 or e.location ilike $3) order by ${order}`, [ctx.today, manageScope(ctx), likeTerm(f.q)]);
    const own = new Set(
      (await many<{ event_id: string }>(tx, "select event_id from event_registrations where person_id = any($1::uuid[]) and status <> 'cancelled'", [ownPeople(ctx)])).map((r) => r.event_id),
    );
    // Many events share an audience, so each distinct one is asked once.
    const known = new Map<string, boolean>();
    const visible: EventRow[] = [];
    for (const e of all) {
      if (!e.managed) {
        if (managersOnly) continue;
        if (!own.has(e.id)) {
          const key = canonical("audience", e.audience);
          if (!known.has(key)) known.set(key, await inAudience(tx, ctx, e.audience));
          if (!known.get(key)) continue;
        }
      }
      visible.push(e);
    }
    const pages = Math.max(1, Math.ceil(visible.length / EVENTS_PAGE));
    const page = Math.min(Math.max(1, Math.trunc(f.page ?? 1) || 1), pages);
    const rows = visible.slice((page - 1) * EVENTS_PAGE, page * EVENTS_PAGE);
    const ids = rows.map((r) => r.id);
    const counts = new Map(
      (
        await many<{ event_id: string; n: number }>(
          tx,
          "select event_id, count(*)::int as n from event_registrations where event_id = any($1::uuid[]) and status='registered' group by event_id",
          [ids],
        )
      ).map((c) => [c.event_id, c.n]),
    );
    const mine = await many<{ event_id: string; person_id: string; name: string; status: "registered" | "waitlisted" }>(
      tx,
      `select r.event_id, r.person_id, p.display_name as name, r.status from event_registrations r join people p on p.id=r.person_id
        where r.event_id = any($1::uuid[]) and r.person_id = any($2::uuid[]) and r.status <> 'cancelled' order by p.display_name`,
      [ids, ownPeople(ctx)],
    );
    return {
      rows: rows.map((e) =>
        summary(
          e,
          counts.get(e.id) ?? 0,
          mine.filter((m) => m.event_id === e.id).map(({ person_id, name, status }) => ({ person_id, name, status })),
        ),
      ),
      total: visible.length,
      page,
      pages,
    };
  });
}

export interface EventPerson {
  person_id: string;
  name: string;
  self: boolean;
  status: "registered" | "waitlisted" | null;
  /** Own place on the waiting list; says nothing about who else is waiting. */
  position: number | null;
  can_register: boolean;
  can_cancel: boolean;
}

export interface EventDetail extends EventSummary {
  description: string | null;
  cancel_reason: string | null;
  capacity: number | null;
  started: boolean;
  over: boolean;
  registration_open: boolean;
  people: EventPerson[];
  /** Managers of this event only. */
  manage: null | {
    version: number;
    published_at: Date | null;
    campus_id: string | null;
    audience: Audience;
    audienceLabels: { campuses: string[]; sections: string[]; roles: Role[] };
    /** Accounts in the audience today. */
    recipients: number;
    counts: { registered: number; waitlisted: number; came: number; absent: number; unrecorded: number };
  };
}

/** One event as the caller may see it. Outside the audience, and drafts of others, are "not found". */
export async function getEvent(ctx: WorkspaceCtx, eventId: string): Promise<EventDetail> {
  assertModule(ctx, "events");
  return ctxTx(ctx, async (tx) => {
    const e = await loadEvent(tx, ctx, eventId);
    const invited = !!e.published_at && (await inAudience(tx, ctx, e.audience));
    if (!e.managed && !invited && !(e.published_at && (await hasOwnRegistration(tx, ctx, e.id)))) throw notFound();
    const n = (await one<{ registered: number; waitlisted: number; came: number; absent: number }>(
      tx,
      `select count(*) filter (where status='registered')::int as registered, count(*) filter (where status='waitlisted')::int as waitlisted,
              count(*) filter (where attended)::int as came, count(*) filter (where not attended)::int as absent from event_registrations where event_id=$1`,
      [e.id],
    ))!;
    const started = hasStarted(ctx, e);
    const live = e.status === "published" && e.registration === "open";
    const open = live && !started && !(e.registration_closes_on && ctx.today > e.registration_closes_on);
    const mine = await many<{ person_id: string; name: string; status: "registered" | "waitlisted" | null; position: number | null }>(
      tx,
      `select p.id as person_id, p.display_name as name, r.status,
              case when r.status='waitlisted' then (select count(*)::int from event_registrations o where o.event_id=$1 and o.status='waitlisted' and (o.queued_at, o.id) <= (r.queued_at, r.id)) end as position
         from people p left join event_registrations r on r.person_id=p.id and r.event_id=$1 and r.status <> 'cancelled'
        where p.id = any($2::uuid[]) order by p.id <> $3, p.display_name`,
      [e.id, ownPeople(ctx), ctx.personId],
    );
    const people: EventPerson[] = [];
    if (e.registration === "open" && e.published_at)
      for (const m of mine) {
        const self = m.person_id === ctx.personId;
        const eligible = invited && (self ? ctx.isStudent || ctx.isEmployee : await learnerInAudience(tx, ctx, e.audience, m.person_id));
        if (!m.status && !eligible) continue;
        people.push({ ...m, self, can_register: open && !m.status && eligible, can_cancel: live && !started && !!m.status });
      }
    return {
      ...summary(
        e,
        n.registered,
        mine.flatMap((m) => (m.status ? [{ person_id: m.person_id, name: m.name, status: m.status }] : [])),
      ),
      description: e.description,
      cancel_reason: e.cancel_reason,
      capacity: e.capacity,
      started,
      over: isOver(ctx, e),
      registration_open: open,
      people,
      manage: e.managed
        ? {
            version: e.version,
            published_at: e.published_at,
            campus_id: e.campus_id,
            audience: aud(e.audience),
            audienceLabels: await audienceLabels(tx, aud(e.audience)),
            recipients: (await audienceUserIds(tx, aud(e.audience), ctx.today)).length,
            counts: { ...n, unrecorded: n.registered - n.came - n.absent },
          }
        : null,
    };
  });
}

async function audienceLabels(tx: Queryable, a: Audience) {
  const names = async (table: "campuses" | "sections", ids: string[]) =>
    ids.length ? (await many<{ name: string }>(tx, `select name from ${table} where id = any($1::uuid[]) order by name`, [ids])).map((r) => r.name) : [];
  return { campuses: await names("campuses", a.campusIds), sections: await names("sections", a.sectionIds), roles: a.roles };
}
