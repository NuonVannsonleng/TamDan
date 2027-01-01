import "server-only";
// How a school is getting on in its first weeks, for the operator: counts only, never a name or a record.
import { assertOperator } from "../access/operator";
import type { UserRow } from "./accounts";
import { many, one, systemTx, tenantTx } from "../db";
import { notFound } from "../errors";
import { ensureSessions } from "./academics";
import { addDays, startOfWeek, todayInTz } from "@/lib/dates";
import type { Role } from "@/lib/permissions";

export const PROGRESS_WEEKS = 4;

export interface SchoolProgress {
  setupDone: boolean;
  members: { role: Role; n: number }[];
  /** Members who used TamDan in the last seven days. */
  activeMembers: number;
  waitingInvitations: number;
  feedback: number;
  /** Newest first. The first one is the current week, up to today. */
  weeks: { starts: string; classes: number; registers: number; news: number }[];
}

export async function schoolProgress(user: UserRow | null, institutionId: string, opts: { today?: string } = {}): Promise<SchoolProgress> {
  assertOperator(user);
  const base = await systemTx(async (tx) => {
    const i = await one<{ timezone: string; setup_completed_at: Date | null }>(tx, "select timezone, setup_completed_at from institutions where id=$1", [institutionId]);
    if (!i) throw notFound();
    const today = opts.today ?? todayInTz(i.timezone);
    const first = addDays(startOfWeek(today), -7 * (PROGRESS_WEEKS - 1));
    const members = await many<{ role: Role; n: number }>(
      tx,
      `select g.role, count(distinct m.id)::int as n from memberships m join role_grants g on g.membership_id=m.id and g.revoked_at is null
        where m.institution_id=$1 and m.status='active' group by g.role order by n desc, g.role`,
      [institutionId],
    );
    const c = (await one<{ active: number; waiting: number; feedback: number }>(
      tx,
      `select (select count(distinct m.user_id)::int from memberships m join auth_sessions s on s.user_id=m.user_id
                where m.institution_id=$1 and m.status='active' and s.last_seen_at > now() - interval '7 days') as active,
              (select count(*)::int from invitations where institution_id=$1 and accepted_at is null and revoked_at is null and expires_at > now()) as waiting,
              (select count(*)::int from feedback where institution_id=$1) as feedback`,
      [institutionId],
    ))!;
    const news = await many<{ date: string; n: number }>(
      tx,
      `select (published_at at time zone $4)::date as date, count(*)::int as n from announcements
        where institution_id=$1 and (published_at at time zone $4)::date between $2 and $3 group by 1`,
      [institutionId, first, today, i.timezone],
    );
    return { i, today, first, members, c, news };
  });
  const { i, today, first, members, c, news } = base;
  // A day's classes exist only once somebody has opened that day, so make them first. Otherwise a school
  // where nobody takes attendance would look like one without classes. Inside the school's own scope,
  // because a holiday of another school must not count.
  const classes = await tenantTx({ institutionId, userId: null }, async (tx) => {
    await ensureSessions(tx, institutionId, first, today);
    return many<{ date: string; classes: number; registers: number }>(
      tx,
      `select s.date, count(*)::int as classes, count(r.id)::int as registers from class_sessions s
         left join attendance_registers r on r.session_id=s.id and r.status='submitted'
        where s.institution_id=$1 and s.status='scheduled' and s.date between $2 and $3 group by s.date`,
      [institutionId, first, today],
    );
  });
  const sum = <T extends { date: string }>(rows: T[], starts: string, of: (r: T) => number) =>
    rows.filter((r) => r.date >= starts && r.date < addDays(starts, 7)).reduce((a, r) => a + of(r), 0);
  return {
    setupDone: !!i.setup_completed_at,
    members,
    activeMembers: c.active,
    waitingInvitations: c.waiting,
    feedback: c.feedback,
    weeks: Array.from({ length: PROGRESS_WEEKS }, (_, k) => addDays(startOfWeek(today), -7 * k)).map((starts) => ({
      starts,
      classes: sum(classes, starts, (r) => r.classes),
      registers: sum(classes, starts, (r) => r.registers),
      news: sum(news, starts, (r) => r.n),
    })),
  };
}
