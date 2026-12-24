// What the home screen counts. Every number comes from the service behind the page it links to, which
// checks access again, so a number never says more than that page does.
import { many } from "../db";
import { AppError } from "../errors";
import { can, campusScope, ctxTx, moduleEnabled, type WorkspaceCtx } from "../access/context";
import { hhmm, addDays, nowTimeInTz } from "@/lib/dates";
import { listCycles } from "./admissions";
import type { TodaySession } from "./attendance";
import { listCoverSessions } from "./cover";
import { listInvoices } from "./fees";
import { reviewQueue } from "./gradebook";
import { canSeeQueue, listQueue } from "./help";
import { deskSummary } from "./library";
import { listLeaveRequests } from "./leave";
import { reviewCount } from "./online-payments";
import { myAssignments } from "./submissions";

export interface Todo {
  /** Text: home.todo.<key>, or home.todo.<key>One for a single one. */
  key: "registers" | "cover" | "leave" | "review" | "publish" | "admissions" | "khqr" | "overdue" | "help" | "holds" | "books" | "assignments";
  count: number;
  /** Inside the workspace. */
  path: string;
  /** Something is already late. */
  late?: boolean;
}

const COVER_DAYS = 7;

/** Work that waits for the caller, late things first. `missing`: today's registers that aren't in yet. */
export async function todos(ctx: WorkspaceCtx, missing: TodaySession[] = []): Promise<Todo[]> {
  const now = nowTimeInTz(ctx.institution.timezone);
  const ask = async (on: boolean, read: () => Promise<Todo[]>): Promise<Todo[]> => {
    if (!on) return [];
    try {
      return await read();
    } catch (e) {
      if (e instanceof AppError) return []; // that page would refuse too
      throw e;
    }
  };
  const m = (k: Parameters<typeof moduleEnabled>[1]) => moduleEnabled(ctx, k);
  const lists = await Promise.all([
    ask(missing.length > 0, async () => [
      { key: "registers", count: missing.filter((s) => s.date < ctx.today || hhmm(s.end_time) <= now).length, path: `/attendance?date=${ctx.today}&state=missing`, late: true },
    ]),
    ask(m("leave") && can(ctx, "cover.manage"), async () => [{ key: "cover", count: (await listCoverSessions(ctx, { days: COVER_DAYS })).uncovered, path: `/cover?days=${COVER_DAYS}`, late: true }]),
    ask(m("fees") && can(ctx, "finance.view"), async () => [
      { key: "khqr", count: await reviewCount(ctx), path: "/finance/online", late: true },
      { key: "overdue", count: (await listInvoices(ctx, { filter: "overdue" })).total, path: "/finance/invoices?filter=overdue", late: true },
    ]),
    ask(m("library") && can(ctx, "library.manage"), async () => {
      const d = await deskSummary(ctx);
      return [
        { key: "books", count: d.overdue, path: "/library/loans", late: true },
        { key: "holds", count: d.ready, path: "/library/holds" },
      ];
    }),
    ask(m("leave") && can(ctx, "leave.manage"), async () => [{ key: "leave", count: (await listLeaveRequests(ctx, { status: "pending" })).total, path: "/leave/requests" }]),
    ask(m("gradebook") && can(ctx, "grades.review"), async () => {
      const q = await reviewQueue(ctx);
      return [
        { key: "review", count: q.inReview.length, path: "/gradebook/review" },
        { key: "publish", count: q.approved.length, path: "/gradebook/review" },
      ];
    }),
    ask(m("admissions") && can(ctx, "admissions.manage"), async () => {
      const ids = (await listCycles(ctx)).map((c) => c.id);
      const rows = await ctxTx(ctx, (tx) =>
        many<{ cycle_id: string; n: number }>(tx, "select cycle_id, count(*)::int as n from applications where cycle_id = any($1::uuid[]) and status in ('submitted','under_review') group by cycle_id", [ids]),
      );
      return [{ key: "admissions", count: rows.reduce((s, r) => s + r.n, 0), path: rows.length === 1 ? `/admissions/${rows[0]!.cycle_id}` : "/admissions" }];
    }),
    ask(m("help") && canSeeQueue(ctx), async () => [{ key: "help", count: (await listQueue(ctx, { status: "open" })).total, path: "/help/queue?status=open" }]),
    ask(m("assignments") && ctx.isStudent, async () => {
      const open = (await myAssignments(ctx)).filter((a) => a.status === "open");
      return [{ key: "assignments", count: open.length, path: open.length === 1 ? `/assignments/${open[0]!.id}` : "/assignments" }];
    }),
  ] satisfies Promise<Todo[]>[]);
  return lists
    .flat()
    .filter((x) => x.count > 0)
    .sort((a, b) => Number(!!b.late) - Number(!!a.late));
}

export interface AttendanceDay {
  date: string;
  absent: number;
  attended: number;
  /** Everyone counted: attended + absent. Excused learners are left out, as in every rate. */
  eligible: number;
}
const TREND_DAYS = 10;

/** The last days that have submitted registers, oldest first. Class sessions are counted one by one. */
export async function attendanceTrend(ctx: WorkspaceCtx): Promise<AttendanceDay[]> {
  const scope = campusScope(ctx, "attendance.view");
  const rows = await ctxTx(ctx, (tx) =>
    many<AttendanceDay>(
      tx,
      `select cs.date, count(*) filter (where ae.status='absent')::int as absent, count(*) filter (where ae.status in ('present','late'))::int as attended,
              count(*) filter (where ae.status in ('present','late','absent'))::int as eligible
         from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id and ar.status='submitted'
         join class_sessions cs on cs.id=ar.session_id and cs.status='scheduled' join sections s on s.id=cs.section_id
        where cs.date between $1 and $2 and ($3::uuid[] is null or s.campus_id = any($3))
        group by cs.date order by cs.date desc limit ${TREND_DAYS}`,
      [addDays(ctx.today, -45), ctx.today, scope],
    ),
  );
  return rows.reverse();
}
