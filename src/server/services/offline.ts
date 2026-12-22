// Offline attendance: hands a teacher today's own (or covered) registers to keep on one device and
// takes the marks back later. Every rule stays in attendance.ts: this file reads through
// sessionsOn()/getRegister() and writes only through submitRegister()/saveDraft(), which check the
// assignment, the class list, the date and the version again. See docs/OFFLINE.md.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError, forbidden, invalid, zodFields } from "../errors";
import { assertCan, assertModule, ctxTx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { addDays } from "@/lib/dates";
import { OFFLINE_MARKS, type OfflinePack, type OfflineSession, type SendResult } from "@/lib/offline/types";
import { audit } from "./audit";
import { getRegister, saveDraft, sessionsOn, submitRegister, type RegisterView } from "./attendance";

/** The moment a calendar date starts in a time zone (epoch ms). */
export function startOfDate(date: string, timeZone: string): number {
  const wall = Date.parse(date + "T00:00:00Z");
  const offset = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
        .formatToParts(new Date(t))
        .map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  // Twice: the offset at the first guess may be the one from before a clock change.
  return wall - offset(wall - offset(wall));
}

/** Today's registers this person may take now and that are not submitted yet. */
export async function prepareOffline(ctx: WorkspaceCtx, now = Date.now()): Promise<OfflinePack> {
  assertModule(ctx, "offlineAttendance");
  assertCan(ctx, "attendance.take");
  if (ctx.plan.state === "read_only") throw forbidden("error.planReadOnly");
  const mine = (await sessionsOn(ctx, ctx.today, { mine: true })).filter((s) => s.can_take);
  const sessions: OfflineSession[] = [];
  let submittedCount = 0;
  for (const s of mine) {
    const v = await getRegister(ctx, s.id);
    if (v.register?.status === "submitted") {
      submittedCount++;
      continue;
    }
    if (!v.access.take) continue;
    sessions.push({
      sessionId: s.id,
      label: s.course_name && s.course_name !== s.section_name ? `${s.course_name} · ${s.section_name}` : s.section_name,
      date: s.date,
      startTime: s.start_time,
      endTime: s.end_time,
      baseVersion: v.register?.version ?? 0,
      submitKey: `offline-${randomUUID()}`,
      // Named fields only: notes and anything added to the register later stay on the server.
      learners: v.entries.map((e) => ({ personId: e.person_id, displayName: e.display_name, localName: e.local_name, studentNumber: e.student_number })),
      marks: v.entries.flatMap((e) => (e.status ? [{ personId: e.person_id, status: e.status }] : [])),
    });
  }
  await ctxTx(ctx, (tx) =>
    audit(tx, ctx.institution.id, "attendance.offlinePrepared", "institution", ctx.institution.id, {
      sessions: sessions.length,
      learners: sessions.reduce((n, s) => n + s.learners.length, 0),
    }),
  );
  return {
    userId: ctx.user.id,
    institutionId: ctx.institution.id,
    institutionName: ctx.institution.name,
    slug: ctx.institution.slug,
    timezone: ctx.institution.timezone,
    date: ctx.today,
    serverNow: now,
    expiresAt: startOfDate(addDays(ctx.today, 1), ctx.institution.timezone),
    sessions,
    submittedCount,
  };
}

const sendSchema = z.object({
  userId: z.string().uuid(),
  institutionId: z.string().uuid(),
  sessionId: z.string().uuid(),
  baseVersion: z.number().int().min(0),
  submitKey: z.string().min(8).max(100),
  finished: z.boolean(),
  marks: z.array(z.object({ personId: z.string().uuid(), status: z.enum(OFFLINE_MARKS).nullable() })).max(2000),
});
type Send = z.output<typeof sendSchema>;

/**
 * Takes one register from a device: submitted when finished, otherwise saved as a draft. Refusals
 * the teacher must understand come back as results, because the device treats each differently.
 */
export async function sendOffline(ctx: WorkspaceCtx, input: unknown): Promise<SendResult> {
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) throw invalid(zodFields(parsed.error.issues));
  const d = parsed.data;
  if (d.userId !== ctx.user.id || d.institutionId !== ctx.institution.id) return { result: "refused", reason: "account" };
  if (!moduleEnabled(ctx, "offlineAttendance")) return { result: "refused", reason: "module" };
  try {
    return await take(ctx, d);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (e.messageKey === "error.planReadOnly") return { result: "refused", reason: "readOnly" };
    if (e.messageKey === "attendance.error.cancelled") return { result: "refused", reason: "cancelled" };
    if (e.code === "not_found" || e.messageKey === "attendance.error.notYourClass") return { result: "refused", reason: "access" };
    // Someone saved, or the class list changed, between reading the register and writing it.
    if (e.code === "conflict" && e.data?.server) return conflictResult(await getRegister(ctx, d.sessionId), d);
    if (e.code === "validation") return rosterResult(await getRegister(ctx, d.sessionId), d);
    throw e;
  }
}

async function take(ctx: WorkspaceCtx, d: Send): Promise<SendResult> {
  const v = await getRegister(ctx, d.sessionId);
  const reg = v.register;
  // Our own earlier attempt arrived and only its answer was lost. If marks were changed on the
  // device since then, the teacher must hear that the older ones count.
  if (reg?.status === "submitted" && reg.submit_key === d.submitKey) {
    const first = new Map(v.entries.map((e) => [e.person_id, e.original_status]));
    if (d.marks.length !== first.size || d.marks.some((m) => first.get(m.personId) !== m.status)) return conflictResult(v, d);
    return { result: "sent", draft: false, replay: true, version: reg.version, at: reg.submitted_at!.getTime(), left: 0 };
  }
  if (v.session.status === "cancelled") return { result: "refused", reason: "cancelled" };
  if (!v.access.take) return { result: "refused", reason: "access" };
  if (reg?.status === "submitted") return conflictResult(v, d);
  if ((reg?.version ?? 0) !== d.baseVersion) {
    const c = conflictResult(v, d);
    // The same for a draft: it already holds exactly these marks.
    if (!d.finished && reg && !c.rows.length) return { result: "sent", draft: true, replay: true, version: reg.version, at: reg.updated_at.getTime(), left: 0 };
    return c;
  }
  const change = rosterResult(v, d);
  if (d.finished && (change.added || change.removed)) return change;
  const onList = new Map(v.entries.map((e) => [e.person_id, e]));
  const base = {
    sessionId: d.sessionId,
    baseVersion: d.baseVersion,
    // The device doesn't know the notes of an existing draft; saving without them would erase them.
    marks: d.marks.filter((m) => onList.has(m.personId)).map((m) => ({ ...m, note: onList.get(m.personId)!.note })),
  };
  if (d.finished) {
    const r = await submitRegister(ctx, { ...base, submitKey: d.submitKey });
    return { result: "sent", draft: false, replay: r.replay, version: r.version, at: r.submittedAt.getTime(), left: 0 };
  }
  const r = await saveDraft(ctx, base);
  return { result: "sent", draft: true, replay: false, version: r.version, at: r.savedAt.getTime(), left: change.removed };
}

function conflictResult(v: RegisterView, d: Send) {
  const mine = new Map(d.marks.map((m) => [m.personId, m.status]));
  const rows = v.entries
    .map((e) => ({ personId: e.person_id, displayName: e.display_name as string | null, studentNumber: e.student_number as string | null, mine: mine.get(e.person_id) ?? null, server: e.status }))
    .concat(
      d.marks
        .filter((m) => !v.entries.some((e) => e.person_id === m.personId))
        .map((m) => ({ personId: m.personId, displayName: null, studentNumber: null, mine: m.status, server: null })),
    )
    .filter((r) => r.mine !== r.server);
  return { result: "conflict" as const, submitted: v.register?.status === "submitted", rows };
}

function rosterResult(v: RegisterView, d: Send) {
  const sent = new Set(d.marks.map((m) => m.personId));
  return {
    result: "roster" as const,
    added: v.entries.filter((e) => !sent.has(e.person_id)).length,
    removed: d.marks.filter((m) => !v.entries.some((e) => e.person_id === m.personId)).length,
  };
}
