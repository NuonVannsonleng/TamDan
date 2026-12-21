import { one } from "../db";
import { assertCan, campusScope, ctxTx, type WorkspaceCtx } from "../access/context";
import { sessionsOn, attendanceSummary, type TodaySession } from "./attendance";

export interface DirectorDashboard {
  activeStudents: number;
  activeEmployees: number;
  today: { total: number; submitted: number; missing: TodaySession[]; cancelled: number; drafts: number };
  attendance: Awaited<ReturnType<typeof attendanceSummary>>;
}

/** Director dashboard. Institution totals count distinct active people, not enrollments. */
export async function directorDashboard(ctx: WorkspaceCtx, date?: string): Promise<DirectorDashboard> {
  assertCan(ctx, "dashboard.view");
  const day = date ?? ctx.today;
  const scope = campusScope(ctx, "dashboard.view");
  const counts = await ctxTx(ctx, (tx) =>
    one<{ students: number; employees: number }>(
      tx,
      `select (select count(distinct person_id)::int from student_profiles where status='active' and ($1::uuid[] is null or campus_id = any($1))) as students,
              (select count(distinct ep.person_id)::int from employee_profiles ep where ep.status='active'
                 and ($1::uuid[] is null or exists (select 1 from employee_campuses ec where ec.person_id=ep.person_id and ec.campus_id = any($1)))) as employees`,
      [scope],
    ),
  );
  const canAttendance = ctx.perms.has("attendance.view") && ctx.institution.modules.attendance !== false;
  const sessions = canAttendance ? await sessionsOn(ctx, day) : [];
  const live = sessions.filter((s) => s.status === "scheduled");
  return {
    activeStudents: counts!.students,
    activeEmployees: counts!.employees,
    today: {
      total: live.length,
      submitted: live.filter((s) => s.register_status === "submitted").length,
      drafts: live.filter((s) => s.register_status === "draft").length,
      missing: live.filter((s) => s.register_status !== "submitted"),
      cancelled: sessions.length - live.length,
    },
    attendance: canAttendance
      ? await attendanceSummary(ctx, { from: day, to: day })
      : { daily: emptyRate(), sessions: emptyRate(), all: emptyRate(), campuses: [] },
  };
}

function emptyRate() {
  return { present: 0, late: 0, absent: 0, excused: 0, unmarked: 0, attended: 0, eligible: 0, rate: null, submittedRegisters: 0 };
}
