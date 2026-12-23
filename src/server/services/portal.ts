// What a learner and their guardians see first: next classes, newest scores, what is owed and
// attendance. It only combines the existing services, which check every access again, so nothing here
// can show more than their own pages do.
import { ctxTx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { one } from "../db";
import { AppError } from "../errors";
import { addDays } from "@/lib/dates";
import { listSessions, type SessionRow } from "./academics";
import { personAttendance } from "./attendance";
import { learnerResults, type PublishedAssessmentResult } from "./gradebook";
import { payable } from "./online-payments";
import { portalFees, type PortalFees } from "./payments";
import { listEnrollments, myLearners } from "./students";

/** off: the school doesn't use this part. hidden: the school hasn't shared it with this guardian. */
export type Part<T> = T | "off" | "hidden";
export interface RecentScore extends PublishedAssessmentResult {
  section_name: string;
  course_name: string | null;
}
export interface LearnerOverview {
  person_id: string;
  display_name: string;
  student_number: string;
  /** The signed-in learner, not someone's child. */
  self: boolean;
  /** Today's classes, or those of the next day with classes within a week. */
  schedule: Part<{ day: string | null; sessions: SessionRow[] }>;
  /** Newest published scores. */
  scores: Part<RecentScore[]>;
  fees: Part<PortalFees["owed"]>;
  /** Something is owed that can be paid here by KHQR. */
  canPay: boolean;
  attendance: Part<Awaited<ReturnType<typeof personAttendance>>>;
}

const RECENT_SCORES = 3;

async function part<T>(on: boolean, shared: boolean, read: () => Promise<T>): Promise<Part<T>> {
  if (!on) return "off";
  if (!shared) return "hidden";
  try {
    return await read();
  } catch (e) {
    if (e instanceof AppError) return "hidden"; // access ended a moment ago
    throw e;
  }
}

async function overviewOf(ctx: WorkspaceCtx, l: Pick<LearnerOverview, "person_id" | "display_name" | "student_number" | "self">): Promise<LearnerOverview> {
  const g = l.self ? null : ctx.guardianOf.find((x) => x.studentPersonId === l.person_id);
  const id = l.person_id;
  const [schedule, scores, fees, attendance] = await Promise.all([
    part(moduleEnabled(ctx, "academics"), l.self || !!g?.canViewSchedule, async () => {
      const sections = [...new Set((await listEnrollments(ctx, id)).filter((e) => e.end_date === null || e.end_date >= ctx.today).map((e) => e.section_id))];
      const week = sections.length ? await listSessions(ctx, { from: ctx.today, to: addDays(ctx.today, 6), sectionIds: sections }) : [];
      const day = week.map((s) => s.date).sort()[0] ?? null;
      return { day, sessions: week.filter((s) => s.date === day).sort((a, b) => a.start_time.localeCompare(b.start_time)) };
    }),
    part(moduleEnabled(ctx, "gradebook"), l.self || !!g?.canViewResults, async () =>
      (await learnerResults(ctx, id)).sections
        .flatMap((s) => s.assessments.map((a) => ({ ...a, section_name: s.section_name, course_name: s.course_name })))
        .sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime())
        .slice(0, RECENT_SCORES),
    ),
    part(moduleEnabled(ctx, "fees"), l.self || !!g?.canViewFees, async () => (await portalFees(ctx, id)).owed),
    part(moduleEnabled(ctx, "attendance"), l.self || !!g?.canViewAttendance, () => personAttendance(ctx, id)),
  ]);
  const canPay = Array.isArray(fees) && fees.some((f) => f.balanceMinor > 0) && (await payable(ctx, id)).invoices.length > 0;
  return { ...l, schedule, scores, fees, canPay, attendance };
}

/** The signed-in learner first, then every linked learner. Empty for everyone else. */
export async function learnerOverviews(ctx: WorkspaceCtx, only?: string): Promise<LearnerOverview[]> {
  const own = ctx.isStudent
    ? await ctxTx(ctx, (tx) =>
        one<{ person_id: string; display_name: string; student_number: string }>(
          tx,
          "select p.id as person_id, p.display_name, sp.student_number from people p join student_profiles sp on sp.person_id=p.id where p.id=$1",
          [ctx.personId],
        ),
      )
    : null;
  const all = [...(own ? [{ ...own, self: true }] : []), ...(await myLearners(ctx)).map((l) => ({ person_id: l.person_id, display_name: l.display_name, student_number: l.student_number, self: false }))];
  return Promise.all(all.filter((l) => !only || l.person_id === only).map((l) => overviewOf(ctx, l)));
}
