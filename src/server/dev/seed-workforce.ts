// SYNTHETIC DEMO DATA (local development and tests only): staff attendance, contracts and payroll.
//
// Sunrise Demo School: turns on the three modules, adds signed contracts for five of the six
// employees (one ends in 45 days, one is paid by the day, one was amended), and
// no contract for E-005 so "without a contract" has an entry, staff attendance for the last ten
// working days with a late arrival, an absence and one correction, two pay components, and one draft
// payroll run for the current month prepared by the HR officer (the owner can approve it).
//
// Every amount is an invented example, not a salary, allowance or rule of any country; the contract
// terms and component names say so. Needs only the institution id: employees are looked up by their
// demo employee numbers (E-001 … E-006). Running it again changes nothing.
import { many, one, type Queryable } from "../db";
import { addDays, isoWeekday } from "@/lib/dates";
import { computeLine, unitsText, type PayItem } from "../services/payroll";

export interface SeedWorkforceIds {
  /** The institution's local date (YYYY-MM-DD) the demo is built for. */
  today: string;
  /** sunrise-demo institution id. */
  institutionId: string;
}

const TERMS = "Example terms for the demo. The amount is invented.";

export async function seedWorkforce(tx: Queryable, ids: SeedWorkforceIds): Promise<void> {
  const { today, institutionId: inst } = ids;
  if (await one(tx, "select 1 from employment_contracts where institution_id=$1", [inst])) return;
  const info = await one<{ currency: string; working_days: number[] }>(
    tx,
    `update institutions set modules = modules || '{"staffAttendance": true, "contracts": true, "payroll": true}'::jsonb where id=$1 returning currency, working_days`,
    [inst],
  );
  if (!info) throw new Error("seedWorkforce: institution not found");
  const staff = await many<{ person_id: string; employee_number: string; display_name: string; job_title: string; start_date: string; user_id: string | null }>(
    tx,
    `select ep.person_id, ep.employee_number, p.display_name, ep.job_title, ep.start_date, p.user_id
       from employee_profiles ep join people p on p.id=ep.person_id where ep.institution_id=$1 order by ep.employee_number`,
    [inst],
  );
  const by = new Map(staff.map((s) => [s.employee_number, s]));
  const owner = (await one<{ user_id: string }>(
    tx,
    "select m.user_id from memberships m join role_grants g on g.membership_id=m.id where m.institution_id=$1 and g.role='owner' and g.revoked_at is null limit 1",
    [inst],
  ))!.user_id;
  const hr = by.get("E-003")?.user_id ?? owner;
  const cur = info.currency;

  // ── Contracts ──
  type Basis = "monthly" | "daily";
  interface Contract {
    id: string;
    number: string;
    basis: Basis;
    amount: number;
    start: string;
    end: string | null;
  }
  const contracts: Contract[] = [];
  const contract = async (number: string, reference: string, basis: Basis, amount: number, o: { start?: string; end?: string | null; supersedes?: string } = {}) => {
    const e = by.get(number);
    if (!e) return null;
    const start = o.start ?? e.start_date;
    const r = await one<{ id: string }>(
      tx,
      `insert into employment_contracts (institution_id, person_id, reference, job_title, employment_type, start_date, end_date, hours_per_week, pay_basis, pay_amount_minor, currency, terms, status, signed_on, supersedes_id, created_by)
       values ($1,$2,$3,$4,'full_time',$5,$6,40,$7,$8,$9,$10,'signed',$11,$12,$13) returning id`,
      // Nobody prepares their own contract: the owner recorded the HR officer's.
      [inst, e.person_id, reference, e.job_title, start, o.end ?? null, basis, amount, cur, TERMS, start < today ? start : today, o.supersedes ?? null, e.user_id === hr ? owner : hr],
    );
    contracts.push({ id: r!.id, number, basis, amount, start, end: o.end ?? null });
    return r!.id;
  };
  await contract("E-001", "DEMO-2001", "monthly", 90_000);
  await contract("E-002", "DEMO-2002", "monthly", 60_000);
  await contract("E-003", "DEMO-2003", "monthly", 65_000);
  // Dara's contract was amended two months ago; the first one ended the day before.
  const dara = by.get("E-004");
  const amended = addDays(today, -60);
  if (dara && dara.start_date < amended) {
    const first = await contract("E-004", "DEMO-2004", "monthly", 50_000, { end: addDays(amended, -1) });
    await contract("E-004", "DEMO-2004-A", "monthly", 52_500, { start: amended, supersedes: first! });
  } else await contract("E-004", "DEMO-2004", "monthly", 50_000);
  await contract("E-006", "DEMO-2006", "daily", 1_550, { end: addDays(today, 45) });

  // ── Staff attendance: the last ten working days before today ──
  const days: string[] = [];
  for (let d = addDays(today, -1); days.length < 10 && d > addDays(today, -40); d = addDays(d, -1)) if (info.working_days.includes(isoWeekday(d))) days.push(d);
  const worked = new Map<string, { date: string; status: string }[]>();
  for (const [i, date] of days.entries())
    for (const e of staff) {
      if (date < e.start_date) continue;
      const status = e.employee_number === "E-005" && i === 0 ? "late" : e.employee_number === "E-002" && i === 3 ? "absent" : e.employee_number === "E-006" && i === 1 ? "half_day" : "present";
      const corrected = e.employee_number === "E-005" && i === 0;
      const r = await one<{ id: string }>(
        tx,
        `insert into staff_attendance (institution_id, person_id, date, status, check_in, check_out, version, recorded_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [inst, e.person_id, date, status, status === "absent" ? null : status === "late" ? "07:50" : "07:05", status === "absent" ? null : status === "half_day" ? "11:30" : "16:30", corrected ? 2 : 1, hr],
      );
      if (corrected)
        await tx.query("insert into staff_attendance_changes (institution_id, entry_id, old_values, new_values, reason, changed_by) values ($1,$2,$3,$4,$5,$6)", [
          inst,
          r!.id,
          JSON.stringify({ status: "present", check_in: "07:05", check_out: "16:30", note: null }),
          JSON.stringify({ status: "late", check_in: "07:50", check_out: "16:30", note: null }),
          "Demo correction: arrival time was typed wrongly",
          hr,
        ]);
      worked.set(e.person_id, [...(worked.get(e.person_id) ?? []), { date, status }]);
    }

  // ── Components ──
  const component = async (name: string, kind: PayItem["kind"], amount: number | null, bp: number | null) =>
    (await one<{ id: string }>(
      tx,
      "insert into pay_components (institution_id, name, kind, method, amount_minor, currency, percent_bp, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
      [inst, name, kind, amount === null ? "percent" : "fixed", amount, amount === null ? null : cur, bp, hr],
    ))!.id;
  const extra = await component("Example extra (demo)", "earning", 2_500, null);
  const share = await component("Example deduction (demo)", "deduction", null, 150);
  const assigned = new Map<string, PayItem[]>();
  const assign = async (number: string, componentId: string, item: Omit<PayItem, "id" | "source">) => {
    const e = by.get(number);
    if (!e) return;
    const r = await one<{ id: string }>(
      tx,
      "insert into employee_pay_components (institution_id, person_id, component_id, start_date, created_by) values ($1,$2,$3,$4,$5) returning id",
      // Nobody assigns a component to themselves.
      [inst, e.person_id, componentId, e.start_date, e.user_id === hr ? owner : hr],
    );
    assigned.set(e.person_id, [...(assigned.get(e.person_id) ?? []), { ...item, id: r!.id, source: "component" }]);
  };
  for (const n of ["E-004", "E-006"]) await assign(n, extra, { name: "Example extra (demo)", kind: "earning", amountMinor: 2_500, percentBp: null });
  for (const n of ["E-001", "E-002", "E-003", "E-004", "E-006"]) await assign(n, share, { name: "Example deduction (demo)", kind: "deduction", amountMinor: 0, percentBp: 150 });

  // ── One draft run for the current month ──
  const from = `${today.slice(0, 7)}-01`;
  const to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  const run = (await one<{ id: string }>(
    tx,
    "insert into payroll_runs (institution_id, name, period_start, period_end, pay_date, currency, prepared_by) values ($1,$2,$3,$4,$4,$5,$6) returning id",
    [inst, `Demo run ${today.slice(0, 7)}`, from, to, cur, hr],
  ))!.id;
  const worth: Record<string, number> = { present: 10, late: 10, half_day: 5 };
  // Newest contract first, one line per person.
  for (const c of [...contracts].reverse()) {
    const e = by.get(c.number)!;
    if (c.start > to || (c.end && c.end < from)) continue;
    if (await one(tx, "select 1 from payroll_lines where run_id=$1 and person_id=$2", [run, e.person_id])) continue;
    const mine = (worked.get(e.person_id) ?? []).filter((d) => d.date >= from);
    const present = mine.reduce((a, d) => a + (worth[d.status] ?? 0), 0);
    const absent = 10 * mine.filter((d) => d.status === "absent").length;
    const units = c.basis === "daily" && mine.length ? present * 10 : null;
    const a = computeLine(c.basis, c.amount, units, assigned.get(e.person_id) ?? []);
    await tx.query(
      `insert into payroll_lines (institution_id, run_id, person_id, contract_id, employee_number, display_name, pay_basis, rate_minor, units, base_minor, days_present, days_absent, items, gross_minor, deductions_minor, net_minor)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        inst,
        run,
        e.person_id,
        c.id,
        e.employee_number,
        e.display_name,
        c.basis,
        c.amount,
        units === null ? null : unitsText(units),
        a.baseMinor,
        `${Math.floor(present / 10)}.${present % 10}`,
        `${absent / 10}`,
        JSON.stringify(a.items),
        a.grossMinor,
        a.deductionsMinor,
        a.netMinor,
      ],
    );
  }
}
