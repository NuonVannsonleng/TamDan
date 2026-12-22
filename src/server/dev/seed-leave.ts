// Synthetic leave and cover data for one demo institution (local development and tests only).
// Leave types and day counts are examples, labelled as such: TamDan suggests no legal entitlement.
import { many, one, type Queryable } from "../db";
import { addDays } from "@/lib/dates";
import { ensureSessions } from "../services/academics";
import { leaveYearOf, leaveYearRange, workingDays } from "../services/leave";

export interface SeedLeaveIds {
  today: string;
  institutionId: string;
  hrUserId: string;
  /** Teacher who is away from today; needs at least one class on most days. */
  awayPersonId: string;
  awayUserId: string;
  /** Employee whose request is waiting for HR. */
  requesterPersonId: string;
  requesterUserId: string;
  /** Educator on the same campus without classes at the same time; covers the first class. */
  substitutePersonId: string;
}

const START_MONTH = 1;

/** Turns the leave module on for the institution and adds types, requests and one cover assignment. */
export async function seedLeave(tx: Queryable, ids: SeedLeaveIds): Promise<void> {
  const inst = ids.institutionId;
  await tx.query(`update institutions set modules = modules || '{"leave": true}'::jsonb where id=$1`, [inst]);
  await tx.query("insert into workforce_settings (institution_id, leave_year_start_month, updated_by) values ($1,$2,$3) on conflict (institution_id) do nothing", [inst, START_MONTH, ids.hrUserId]);
  const type = async (name: string, paid: boolean, days: number | null, reason: boolean) =>
    (await one<{ id: string }>(tx, "insert into leave_types (institution_id, name, is_paid, allowance_days, reason_required, created_by) values ($1,$2,$3,$4,$5,$6) returning id", [inst, name, paid, days, reason, ids.hrUserId]))!.id;
  const annual = await type("Annual leave (example)", true, 12, false);
  const sick = await type("Sick leave (example)", true, null, true);
  await type("Unpaid leave (example)", false, null, true);

  const working = (await one<{ d: number[] }>(tx, "select working_days as d from institutions where id=$1", [inst]))!.d;
  const holidays = new Set((await many<{ date: string }>(tx, "select date from holidays where institution_id=$1", [inst])).map((h) => h.date));

  const request = async (personId: string, userId: string, typeId: string, start: string, wantedEnd: string, reason: string, approve: boolean) => {
    // Stay inside one leave year, and skip the request if no working day is left (e.g. 31 December).
    const year = leaveYearOf(start, START_MONTH);
    const yearEnd = leaveYearRange(year, START_MONTH).end;
    const end = wantedEnd > yearEnd ? yearEnd : wantedEnd;
    const days = workingDays(start, end, "full", working, holidays);
    if (!days.length) return null;
    const r = (await one<{ id: string }>(
      tx,
      `insert into leave_requests (institution_id, person_id, leave_type_id, start_date, end_date, leave_year, days, reason, status, decided_by, decided_at, submitted_by, version)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::text,$10,case when $9::text='approved' then now() end,$11,$12) returning id`,
      [inst, personId, typeId, start, end, year, days.length, reason, approve ? "approved" : "pending", approve ? ids.hrUserId : null, userId, approve ? 2 : 1],
    ))!.id;
    for (const d of days) await tx.query("insert into leave_request_days (institution_id, request_id, person_id, date) values ($1,$2,$3,$4)", [inst, r, personId, d.date]);
    await tx.query("insert into leave_request_events (institution_id, request_id, to_status, by_user) values ($1,$2,'pending',$3)", [inst, r, userId]);
    if (approve) await tx.query("insert into leave_request_events (institution_id, request_id, from_status, to_status, by_user) values ($1,$2,'pending','approved',$3)", [inst, r, ids.hrUserId]);
    return r;
  };

  const { today } = ids;
  const away = await request(ids.awayPersonId, ids.awayUserId, sick, today, addDays(today, 3), "Synthetic demo reason", true);
  await request(ids.requesterPersonId, ids.requesterUserId, annual, addDays(today, 7), addDays(today, 9), "Synthetic demo reason: family event", false);
  if (!away) return;

  await ensureSessions(tx, inst, today, addDays(today, 3));
  const first = await one<{ id: string }>(
    tx,
    `select cs.id from class_sessions cs join leave_requests lr on lr.id=$2 and cs.date between lr.start_date and lr.end_date
      where cs.institution_id=$1 and cs.status='scheduled'
        and exists (select 1 from teaching_assignments ta where ta.section_id=cs.section_id and ta.person_id=$3 and ta.start_date <= cs.date and (ta.end_date is null or ta.end_date >= cs.date))
      order by cs.date, cs.start_time limit 1`,
    [inst, away, ids.awayPersonId],
  );
  if (first)
    await tx.query("insert into cover_assignments (institution_id, session_id, absent_person_id, cover_person_id, leave_request_id, created_by) values ($1,$2,$3,$4,$5,$6)", [
      inst,
      first.id,
      ids.awayPersonId,
      ids.substitutePersonId,
      away,
      ids.hrUserId,
    ]);
}
