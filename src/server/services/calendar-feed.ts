// A person's own timetable as a private iCalendar address. Calendar apps can't sign in, so the long
// random address is the key: only its hash is stored, and it is shown once. Everything else is asked
// again on every fetch, with the same rules as the timetable page: membership, current classes, the
// module and the plan. A guardian's learners are never included.
import { z } from "zod";
import { many, one, systemQuery, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, zodFields } from "../errors";
import { assertModule, ctxTx, loadWorkspaceCtx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { appUrl } from "../auth/mail";
import { hashToken, newToken } from "../auth/password";
import { rateLimit } from "../auth/rate-limit";
import { addDays } from "@/lib/dates";
import { createT, isLocale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { buildCalendar, localToUtc } from "@/lib/ics";
import { planIncludes } from "@/lib/templates";
import { listSessions, type SessionRow } from "./academics";
import { audit } from "./audit";
import { myCoverSessions } from "./cover";

export const DAYS_BACK = 30;
export const DAYS_AHEAD = 120;
/** listSessions() writes out at most this many days of weekly meetings at once. */
const CHUNK_DAYS = 60;
/** Calendar apps ask a few times a day; this only stops a runaway one. */
const FETCHES_PER_HOUR = 60;

/** Teachers and students have a timetable of their own. */
export const hasOwnTimetable = (ctx: WorkspaceCtx) => ctx.isStudent || (ctx.roles.has("teacher") && ctx.isEmployee);

interface OwnRange {
  section_id: string;
  start_date: string;
  end_date: string | null;
}
/** The caller's own classes that have not ended, with the dates they belong to them. */
async function ownRanges(tx: Queryable, ctx: WorkspaceCtx): Promise<OwnRange[]> {
  return many<OwnRange>(
    tx,
    `select x.section_id, x.start_date, x.end_date from (
       select section_id, start_date, end_date from teaching_assignments where person_id=$1 and $3::boolean
       union all
       select section_id, start_date, end_date from enrollments where person_id=$1 and $4::boolean) x
       join sections s on s.id=x.section_id and s.archived_at is null
      where x.end_date is null or (x.end_date >= $2::date and x.end_date >= x.start_date)`,
    [ctx.personId, ctx.today, ctx.roles.has("teacher") && ctx.isEmployee, ctx.isStudent],
  );
}

// ───────────── The personal page ─────────────

export interface FeedState {
  active: { id: string; created_at: Date; last_used_at: Date | null } | null;
  /** Without a class the address answers "not found". */
  hasClasses: boolean;
}

export async function myFeed(ctx: WorkspaceCtx): Promise<FeedState> {
  assertModule(ctx, "integrations");
  return ctxTx(ctx, async (tx) => ({
    active: await one<NonNullable<FeedState["active"]>>(tx, "select id, created_at, last_used_at from calendar_feeds where membership_id=$1 and revoked_at is null", [ctx.membershipId]),
    hasClasses: hasOwnTimetable(ctx) && (await ownRanges(tx, ctx)).length > 0,
  }));
}

const createSchema = z.object({ requestKey: z.uuid(), replace: z.enum(["true", "false"]).default("false") });

/**
 * Make an address, or replace the current one, which stops working at once. The request key becomes
 * the record's id, so a repeated request can't replace the address that was just shown.
 */
export async function createFeed(ctx: WorkspaceCtx, input: unknown): Promise<{ url: string }> {
  assertModule(ctx, "integrations");
  assertModule(ctx, "academics");
  if (!hasOwnTimetable(ctx)) throw forbidden("integrations.error.noTimetable");
  const r = createSchema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  const token = newToken();
  try {
    await ctxTx(ctx, async (tx) => {
      if (r.data.replace === "true") await tx.query("update calendar_feeds set revoked_at=now() where membership_id=$1 and revoked_at is null", [ctx.membershipId]);
      await tx.query("insert into calendar_feeds (id, institution_id, membership_id, token_hash) values ($1,$2,$3,$4)", [r.data.requestKey, ctx.institution.id, ctx.membershipId, hashToken(token)]);
      await audit(tx, ctx.institution.id, "calendar_feed.created", "calendar_feed", r.data.requestKey, { replaced: r.data.replace === "true" });
    });
  } catch (e) {
    // The same request again, or a second address without "replace".
    if (isUniqueViolation(e, "calendar_feeds_pkey") || isUniqueViolation(e, "calendar_feeds_one_active")) throw conflict("integrations.error.feedExists");
    throw e;
  }
  return { url: appUrl(`/api/calendar/${token}.ics`) };
}

/** Always possible, also when the module is off, not in the plan or the workspace is read-only. */
export async function turnOffFeed(ctx: WorkspaceCtx): Promise<void> {
  await ctxTx(ctx, async (tx) => {
    const f = await one<{ id: string }>(tx, "update calendar_feeds set revoked_at=now() where membership_id=$1 and revoked_at is null returning id", [ctx.membershipId]);
    if (f) await audit(tx, ctx.institution.id, "calendar_feed.revoked", "calendar_feed", f.id, {});
  });
}

// ───────────── The address ─────────────

/** The calendar behind an address, or null when it may not be read, whatever the reason. */
export async function calendarText(token: string, opts: { today?: string } = {}): Promise<string | null> {
  const [f] = await systemQuery<{ id: string; membership_id: string; slug: string; locale: string; user_id: string; email: string; display_name: string; email_verified_at: Date | null }>(
    `select f.id, f.membership_id, i.slug, u.locale, u.id as user_id, u.email, u.display_name, u.email_verified_at
       from calendar_feeds f join memberships m on m.id=f.membership_id join users u on u.id=m.user_id join institutions i on i.id=f.institution_id
      where f.token_hash=$1 and f.revoked_at is null`,
    [hashToken(token)],
  );
  if (!f) return null;
  const full = await loadWorkspaceCtx({ id: f.user_id, email: f.email, display_name: f.display_name, email_verified_at: f.email_verified_at }, f.slug, opts);
  if (!full || full.membershipId !== f.membership_id) return null;
  // Their own timetable only: without the learners they are a guardian of.
  const ctx: WorkspaceCtx = { ...full, guardianOf: [] };
  if (!moduleEnabled(ctx, "integrations") || !planIncludes(ctx.plan.modules, "integrations") || !moduleEnabled(ctx, "academics")) return null;
  const own = await ctxTx(ctx, (tx) => ownRanges(tx, ctx));
  if (!own.length) return null;
  await rateLimit(`calendar:${f.id}`, FETCHES_PER_HOUR, 3600);

  const first = addDays(ctx.today, -DAYS_BACK);
  const last = addDays(ctx.today, DAYS_AHEAD);
  const sessions = new Map<string, SessionRow>();
  for (let from = first; from <= last; from = addDays(from, CHUNK_DAYS + 1)) {
    const end = addDays(from, CHUNK_DAYS);
    for (const s of await listSessions(ctx, { from, to: end < last ? end : last, mine: true, sectionIds: [...new Set(own.map((o) => o.section_id))] }))
      if (own.some((o) => o.section_id === s.section_id && o.start_date <= s.date && (o.end_date === null || o.end_date >= s.date))) sessions.set(s.id, s);
  }
  // Classes they stand in for, as on the timetable page.
  for (const s of await myCoverSessions(ctx, first, last)) if (!sessions.has(s.id)) sessions.set(s.id, s);

  await systemQuery("update calendar_feeds set last_used_at=now() where id=$1", [f.id]);
  const t = createT(messagesFor(isLocale(f.locale) ? f.locale : "en"));
  const tz = ctx.institution.timezone;
  return buildCalendar(
    t("integrations.ics.name", { institution: ctx.institution.name }),
    [...sessions.values()]
      .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time) || a.id.localeCompare(b.id))
      .map((s) => {
        const label = s.course_name && s.course_name !== s.section_name ? `${s.course_name} (${s.section_name})` : s.section_name;
        const cancelled = s.status === "cancelled";
        return {
          uid: `${s.id}@tamdan`,
          start: localToUtc(s.date, s.start_time, tz),
          end: localToUtc(s.date, s.end_time, tz),
          // Many calendar apps ignore STATUS, so the title says it too. The reason may name a person: left out.
          summary: cancelled ? t("integrations.ics.cancelled", { name: label }) : label,
          location: s.room_name,
          cancelled,
        };
      }),
  );
}

/** GET /api/calendar/<token>.ics. Every refusal is the same "not found". */
export async function calendarResponse(file: string): Promise<Response> {
  const reply = (status: number, body: string, type: string, extra: Record<string, string> = {}) =>
    new Response(body, { status, headers: { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", ...extra } });
  try {
    const token = /^([A-Za-z0-9_-]{43})\.ics$/.exec(file)?.[1];
    const text = token ? await calendarText(token) : null;
    return text === null ? reply(404, "Not found", "text/plain") : reply(200, text, "text/calendar", { "Content-Disposition": 'inline; filename="timetable.ics"' });
  } catch (e) {
    if (e instanceof AppError && e.code === "rate_limited") return reply(429, "Too many requests", "text/plain", { "Retry-After": "3600" });
    console.error("[calendar] unexpected error:", (e as Error)?.name);
    return reply(500, "Something went wrong", "text/plain");
  }
}
