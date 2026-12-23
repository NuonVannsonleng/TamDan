// Phase 3 foundation: numbering, balances and the rules the database itself enforces.
import { beforeAll, describe, expect, it } from "vitest";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import { invoiceBalances, insertInvoice, lockInvoices, nextDocumentNumber, billingStudent, feeAccess } from "@/server/services/finance-core";
import { addGuardianLink, createStudent, listGuardianLinks, setGuardianVisibility } from "@/server/services/students";
import { listCampuses } from "@/server/services/campuses";
import { canGrantRole, permissionsForRoles, ROLE_PERMISSIONS } from "@/lib/permissions";
import { defaultModules } from "@/lib/templates";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";

let a: WorkspaceCtx;
let b: WorkspaceCtx;
let s1: string;
let s2: string;
let sB: string;

const issue = (ctx: WorkspaceCtx, personId: string, amount = 30000, currency = "USD") =>
  ctxTx(ctx, async (tx) =>
    insertInvoice(tx, ctx, {
      student: await billingStudent(tx, ctx, personId),
      description: "Term fees",
      currency,
      lines: [{ kind: "charge", description: "Tuition", amountMinor: amount, awardId: null }],
      installments: [{ dueDate: "2026-12-01", amountMinor: amount }],
      issuedOn: "2026-11-01",
    }),
  );

const pay = (ctx: WorkspaceCtx, personId: string, invoiceId: string, amount: number, key: string, currency = "USD") =>
  ctxTx(ctx, async (tx) => {
    const number = await nextDocumentNumber(tx, ctx.institution.id, "receipt");
    const st = await billingStudent(tx, ctx, personId);
    const { rows } = await tx.query<{ id: string }>(
      `insert into payments (institution_id, receipt_number, person_id, campus_id, currency, amount_minor, method, received_on, snapshot, request_key, recorded_by)
       values ($1,$2,$3,$4,$5,$6,'cash','2026-12-10','{}',$7,$8) returning id`,
      [ctx.institution.id, number, personId, st.campus_id, currency, amount, key, ctx.user.id],
    );
    await tx.query("insert into payment_allocations (institution_id, payment_id, invoice_id, person_id, currency, amount_minor) values ($1,$2,$3,$4,$5,$6)", [
      ctx.institution.id,
      rows[0].id,
      invoiceId,
      personId,
      currency,
      amount,
    ]);
    return rows[0].id;
  });

beforeAll(async () => {
  await freshDb();
  const ownerA = await makeUser("Owner A");
  const ownerB = await makeUser("Owner B");
  await makeInstitution(ownerA, "alpha-fin");
  await makeInstitution(ownerB, "beta-fin");
  a = await ctxFor(ownerA, "alpha-fin", "2026-12-21");
  b = await ctxFor(ownerB, "beta-fin", "2026-12-21");
  const [ca] = await listCampuses(a);
  const [cb] = await listCampuses(b);
  s1 = (await createStudent(a, { studentNumber: "S-1", displayName: "One Test", campusId: ca.id, birthDate: "2014-01-01" })).personId;
  s2 = (await createStudent(a, { studentNumber: "S-2", displayName: "Two Test", campusId: ca.id })).personId;
  sB = (await createStudent(b, { studentNumber: "S-1", displayName: "Beta Test", campusId: cb.id })).personId;
});

describe("numbers and balances", () => {
  it("numbers without gaps, separately per institution, even after a rollback", async () => {
    const i1 = await issue(a, s1);
    await expect(ctxTx(a, async (tx) => {
      await nextDocumentNumber(tx, a.institution.id, "invoice");
      throw new Error("lost");
    })).rejects.toThrow("lost");
    const i2 = await issue(a, s2);
    const other = await issue(b, sB);
    expect([i1.number, i2.number, other.number]).toEqual(["INV-000001", "INV-000002", "INV-000001"]);
  });

  it("derives balance, overdue amount and state from payments and reversals", async () => {
    const inv = await issue(a, s1, 30000);
    const read = async () => (await ctxTx(a, (tx) => invoiceBalances(tx, a, "i.id=$1", [inv.id])))[0];
    expect(await read()).toMatchObject({ balance_minor: 30000, overdue_minor: 30000, state: "unpaid", next_due: "2026-12-01" });
    const p = await pay(a, s1, inv.id, 12000, "key-balance-1");
    expect(await read()).toMatchObject({ paid_minor: 12000, balance_minor: 18000, overdue_minor: 18000, state: "partly_paid" });
    await ctxTx(a, async (tx) =>
      tx.query("insert into payment_reversals (institution_id, number, payment_id, reason, reversed_on, reversed_by) values ($1,$2,$3,'typed wrong','2026-12-21',$4)", [
        a.institution.id,
        await nextDocumentNumber(tx, a.institution.id, "reversal"),
        p,
        a.user.id,
      ]),
    );
    expect(await read()).toMatchObject({ paid_minor: 0, balance_minor: 30000, state: "unpaid" });
    expect((await ctxTx(a, (tx) => lockInvoices(tx, a, [inv.id]))).get(inv.id)!.balance_minor).toBe(30000);
  });

  it("refuses lines and schedules that don't add up", async () => {
    await expectCode(
      ctxTx(a, async (tx) =>
        insertInvoice(tx, a, {
          student: await billingStudent(tx, a, s1),
          description: "x",
          currency: "USD",
          lines: [{ kind: "charge", description: "Tuition", amountMinor: 100, awardId: null }],
          installments: [{ dueDate: "2026-12-01", amountMinor: 99 }],
          issuedOn: "2026-12-01",
        }),
      ),
      "validation",
    );
  });
});

describe("rules enforced by the database", () => {
  it("workspace code can't rewrite or delete issued records", async () => {
    const inv = await issue(a, s2, 5000);
    await pay(a, s2, inv.id, 1000, "key-immutable-1");
    for (const sql of [
      "update payments set amount_minor=1",
      "delete from payments",
      "update payment_allocations set amount_minor=1",
      "delete from payment_allocations",
      "update invoice_lines set amount_minor=1",
      "delete from invoice_lines",
      "update invoice_installments set amount_minor=1",
      "update invoices set total_minor=1",
      "delete from invoices",
      "delete from invoice_adjustments",
      "delete from payment_reversals",
      "delete from reconciliations",
      "delete from leave_requests",
      "update leave_requests set days=1",
      "delete from employment_contracts",
      "delete from staff_attendance_changes",
    ])
      await expect(ctxTx(a, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/);
  });

  it("refuses a payment on another learner's invoice or in another currency", async () => {
    const inv = await issue(a, s1, 5000);
    await expect(pay(a, s2, inv.id, 100, "key-cross-1")).rejects.toThrow(/foreign key/);
    await expect(pay(a, s1, inv.id, 100, "key-cross-2", "KHR")).rejects.toThrow(/foreign key/);
  });

  it("refuses the same request key twice and a second reversal", async () => {
    const inv = await issue(a, s1, 5000);
    const p = await pay(a, s1, inv.id, 100, "key-once-1");
    await expect(pay(a, s1, inv.id, 100, "key-once-1")).rejects.toThrow(/unique/);
    const rev = (n: string) =>
      ctxTx(a, (tx) =>
        tx.query("insert into payment_reversals (institution_id, number, payment_id, reason, reversed_on, reversed_by) values ($1,$2,$3,'x','2026-12-21',$4)", [a.institution.id, n, p, a.user.id]),
      );
    await rev("REV-X1");
    await expect(rev("REV-X2")).rejects.toThrow(/unique/);
  });

  it("keeps institutions apart", async () => {
    await expectCode(ctxTx(a, (tx) => billingStudent(tx, a, sB)), "not_found");
    const seen = await ctxTx(a, (tx) => tx.query<{ institution_id: string }>("select distinct institution_id from invoices"));
    expect(seen.rows).toEqual([{ institution_id: a.institution.id }]);
    const [foreign] = await systemQuery<{ id: string }>("select id from invoices where institution_id=$1", [b.institution.id]);
    await expectCode(ctxTx(a, (tx) => lockInvoices(tx, a, [foreign.id])), "not_found");
  });

  it("every new table with an institution has row-level security", async () => {
    const open = await systemQuery<{ relname: string }>(
      `select c.relname from pg_class c join pg_attribute t on t.attrelid=c.oid and t.attname='institution_id' and not t.attisdropped
        where c.relkind='r' and c.relnamespace='public'::regnamespace and not c.relrowsecurity`,
    );
    expect(open).toEqual([]);
  });
});

describe("roles and modules", () => {
  it("keeps HR and finance apart from directors and from each other", () => {
    const director = permissionsForRoles(["director"]);
    for (const p of ["leave.manage", "contracts.manage", "payroll.manage", "staffAttendance.manage", "finance.view", "payments.record", "employees.hr"] as const) expect(director.has(p), p).toBe(false);
    expect(director.has("cover.manage")).toBe(true);
    expect(ROLE_PERMISSIONS.finance_officer.some((p) => p.startsWith("students.") || p.startsWith("employees.") || p.startsWith("grades."))).toBe(false);
    expect(ROLE_PERMISSIONS.hr_officer.some((p) => p.startsWith("students.") || p === "finance.view")).toBe(false);
  });
  it("a director can't hand out finance or HR powers they don't hold", () => {
    const d = { roles: [{ role: "director" as const, campusId: null }] };
    expect(canGrantRole(d, "finance_officer", null)).toBe(false);
    expect(canGrantRole(d, "hr_officer", null)).toBe(false);
    expect(canGrantRole(d, "teacher", null)).toBe(true);
    expect(canGrantRole({ roles: [{ role: "owner", campusId: null }] }, "finance_officer", null)).toBe(true);
  });
  it("starts with the new modules off", () => {
    expect(defaultModules("school")).toMatchObject({ leave: false, staffAttendance: false, contracts: false, payroll: false, fees: false, attendance: true });
  });
});

describe("guardian visibility", () => {
  it("shows fees unless staff turn them off on the link, from the next request", async () => {
    const g = await makeUser("Guardian Fee");
    const link = await addGuardianLink(a, { studentPersonId: s1, name: "Guardian Fee", email: g.email });
    const [row] = await listGuardianLinks(a, s1);
    expect(row).toMatchObject({ can_view_fees: true, can_view_results: true });
    await systemQuery("update people set user_id=$2 where id=$1", [link.guardianPersonId, g.id]);
    const [m] = await systemQuery<{ id: string }>("insert into memberships (institution_id, user_id, person_id) values ($1,$2,$3) returning id", [a.institution.id, g.id, link.guardianPersonId]);
    await systemQuery("insert into role_grants (institution_id, membership_id, role, source) values ($1,$2,'guardian','guardian')", [a.institution.id, m.id]);
    const access = async (person: string) => {
      const c = await ctxFor(g, "alpha-fin", "2026-12-21");
      return ctxTx(c, (tx) => feeAccess(tx, c, person));
    };
    expect(await access(s1)).toBe("guardian");
    expect(await access(s2)).toBeNull();
    await setGuardianVisibility(a, link.id, "fees", false);
    expect(await access(s1)).toBeNull();
    await setGuardianVisibility(a, link.id, "fees", true);
    expect(await access(s1)).toBe("guardian");
    await expectCode(setGuardianVisibility(a, link.id, "attendance", false), "validation");
    await expectCode(setGuardianVisibility(b, link.id, "fees", true), "not_found");
  });
});
