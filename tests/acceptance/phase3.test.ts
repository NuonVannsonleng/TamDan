// Phase 3 acceptance (spec section 8): both spec outcomes on the demo institution, and rules that cut
// across the workforce and finance modules. Details of each module are in tests/{leave,workforce,
// fees,payments,finance-core,money}.test.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { freshDb } from "../helpers";
import { codeOf, demoCtx, demoUser, personByNumber, TODAY } from "./helpers";
import { seedDemo } from "@/server/dev/seed";
import { systemQuery, tenantTx } from "@/server/db";
import { loadWorkspaceCtx, type WorkspaceCtx } from "@/server/access/context";
import { MODULES, type ModuleKey } from "@/lib/templates";
import { addDays } from "@/lib/dates";
import * as leave from "@/server/services/leave";
import * as cover from "@/server/services/cover";
import * as attendance from "@/server/services/attendance";
import * as staff from "@/server/services/staff-attendance";
import * as contracts from "@/server/services/contracts";
import * as payroll from "@/server/services/payroll";
import * as fees from "@/server/services/fees";
import * as payments from "@/server/services/payments";
import { getStudent, revokeGuardianLink } from "@/server/services/students";
import { offboardEmployee } from "@/server/services/employees";

const S = "sunrise-demo";
const as = (who: string, today = TODAY) => demoCtx(who, S, today);
const TABLES = [
  "leave_types", "leave_requests", "leave_request_days", "leave_request_events", "cover_assignments", "staff_attendance", "staff_attendance_changes",
  "employment_contracts", "pay_components", "employee_pay_components", "payroll_runs", "payroll_lines", "fee_plans", "scholarships", "scholarship_awards",
  "invoices", "invoice_lines", "invoice_installments", "invoice_adjustments", "payments", "payment_allocations", "payment_reversals", "document_counters",
];

describe("acceptance · phase 3", () => {
  beforeAll(async () => {
    await freshDb();
    await seedDemo({ today: TODAY });
  });

  it("outcome 1: HR approves leave and arranges cover; the substitute takes the register", async () => {
    const dara = await as("dara");
    const hr = await as("sunrise.hr");
    const mine = await leave.myLeave(dara);
    const pending = mine.requests.find((r) => r.status === "pending")!;
    expect(await codeOf(leave.decideLeave(dara, { requestId: pending.id, version: 1, decision: "approve" }))).toBe("forbidden");

    const seen = await leave.getLeaveRequest(hr, pending.id);
    expect(seen.sessions.length).toBeGreaterThan(0);
    const decided = await leave.decideLeave(hr, { requestId: pending.id, version: seen.version, decision: "approve" });
    expect(decided).toMatchObject({ status: "approved", uncovered: seen.sessions.length });

    const list = await cover.listCoverSessions(hr);
    const open = list.rows.find((r) => r.absent_person_id === dara.personId && r.needs_cover)!;
    const options = await cover.getCoverOptions(hr, open.session_id, dara.personId);
    const channary = options.available.find((c) => c.name === "Channary Demo")!;
    await cover.assignCover(hr, { sessionId: open.session_id, absentPersonId: dara.personId, coverPersonId: channary.person_id, currentCoverId: "" });

    const sub = await as("sunrise.substitute", open.date);
    const reg = await attendance.getRegister(sub, open.session_id);
    expect(reg.entries).toHaveLength(20);
    await attendance.submitRegister(sub, { sessionId: open.session_id, baseVersion: 0, submitKey: randomUUID(), marks: reg.entries.map((e) => ({ personId: e.person_id, status: "present" })) });
    expect((await attendance.getRegister(await as("sunrise.director", open.date), open.session_id)).register?.status).toBe("submitted");
    // Covering one class gives nothing else.
    expect(sub.teachingSectionIds).toEqual([]);
    expect(await codeOf(getStudent(sub, reg.entries[0].person_id))).toBe("not_found");
  });

  it("outcome 2: a cashier records a partial payment and the receipt shows the remaining balance", async () => {
    const cashier = await as("sunrise.finance");
    const learner = await personByNumber(S, "S-004");
    const { currencies } = await payments.openInvoices(cashier, learner);
    const usd = currencies.find((c) => c.currency === "USD")!;
    expect(usd.balanceMinor).toBe(43000); // USD 450.00 less a USD 20.00 credit
    const paid = await payments.recordPayment(cashier, {
      personId: learner,
      currency: "USD",
      amount: "130.00",
      method: "cash",
      receivedOn: TODAY,
      allocations: [{ invoiceId: usd.invoices[0].id, amount: "130.00" }],
      requestKey: randomUUID(),
    });
    const receipt = await payments.getReceipt(cashier, paid.id);
    expect(receipt.snapshot).toMatchObject({ amountMinor: 13000, remainingMinor: 30000, currency: "USD" });
    const inv = await fees.getInvoice(cashier, usd.invoices[0].id);
    expect(inv.invoice).toMatchObject({ balance_minor: 30000, state: "partly_paid" });
    const overview = (await payments.openInvoices(cashier, learner)).currencies.find((c) => c.currency === "USD")!;
    expect(overview.balanceMinor).toBe(30000);
  });

  it("unpaid leave reaches the staff sheet without its type, and flags payroll without changing pay", async () => {
    const bopha = await as("sunrise.registrar");
    const hr = await as("sunrise.hr");
    const day = addDays(TODAY, 1);
    const unpaid = (await leave.listLeaveTypes(bopha)).find((t) => !t.is_paid)!;
    const req = await leave.requestLeave(bopha, { leaveTypeId: unpaid.id, startDate: day, endDate: day, reason: "private-reason-xyz", requestKey: randomUUID() });
    await leave.decideLeave(hr, { requestId: req.id, version: 1, decision: "approve" });

    const sheet = await staff.getStaffSheet(await as("sunrise.hr", day), { date: day });
    expect(sheet.rows.find((r) => r.personId === bopha.personId)).toMatchObject({ leave: "full", entry: null });
    expect(JSON.stringify(sheet)).not.toMatch(/private-reason|Unpaid leave/);

    const [run] = await payroll.listRuns(hr);
    const before = (await payroll.getRun(hr, run.id)).lines.find((l) => l.person_id === bopha.personId)!;
    await payroll.generateLine(hr, run.id, bopha.personId);
    const view = await payroll.getRun(hr, run.id);
    const after = view.lines.find((l) => l.person_id === bopha.personId)!;
    expect(after.flags).toContain("unpaid_leave");
    expect(after.net_minor).toBe(before.net_minor);
    expect(JSON.stringify(view)).not.toContain("private-reason");
    // Nor does the audit log, which directors can read.
    expect(JSON.stringify(await systemQuery("select details from audit_events"))).not.toContain("private-reason");
  });

  it("each module can be switched off alone, and then refuses even the owner", async () => {
    const user = await demoUser("sunrise.owner");
    const all = Object.fromEntries(MODULES.map((m) => [m, true])) as Record<ModuleKey, boolean>;
    const [before] = await systemQuery<{ modules: Record<string, boolean> }>("select modules from institutions where slug=$1", [S]);
    const set = async (mods: Record<string, boolean>) => {
      await systemQuery("update institutions set modules=$2 where slug=$1", [S, JSON.stringify(mods)]);
      return (await loadWorkspaceCtx(user, S, { today: TODAY }))!;
    };
    const probes: Record<string, (c: WorkspaceCtx) => Promise<unknown>> = {
      leave: (c) => leave.listLeaveRequests(c),
      staffAttendance: (c) => staff.getStaffSheet(c),
      contracts: (c) => contracts.listContracts(c),
      payroll: (c) => payroll.listRuns(c),
      fees: (c) => fees.listPlans(c),
    };
    for (const m of Object.keys(probes)) {
      const off = await set({ ...all, [m]: false });
      for (const [other, p] of Object.entries(probes)) {
        const refused = other === m || (m === "contracts" && other === "payroll");
        expect(await codeOf(p(off)), `${m} off → ${other}`).toBe(refused ? "forbidden" : "ok");
      }
      if (m === "fees") expect(await codeOf(payments.listPayments(off, { from: TODAY, to: TODAY }))).toBe("forbidden");
      if (m === "leave") expect(await codeOf(cover.listCoverSessions(off))).toBe("forbidden");
    }
    // Everything that depends on employee or student records goes off with them.
    const noStaff = await set({ ...all, employees: false });
    for (const m of ["leave", "staffAttendance", "contracts", "payroll"]) expect(await codeOf(probes[m](noStaff)), m).toBe("forbidden");
    expect(await codeOf(probes.fees(await set({ ...all, students: false })))).toBe("forbidden");
    await set(before.modules);
  });

  it("keeps HR, finance, directors and teachers in their own areas", async () => {
    const probes: Record<string, (c: WorkspaceCtx) => Promise<unknown>> = {
      leaveQueue: (c) => leave.listLeaveRequests(c),
      cover: (c) => cover.listCoverSessions(c),
      staffSheet: (c) => staff.getStaffSheet(c),
      contracts: (c) => contracts.listContracts(c),
      payroll: (c) => payroll.listRuns(c),
      invoices: (c) => fees.listInvoices(c),
      payments: (c) => payments.listPayments(c, { from: TODAY, to: TODAY }),
      reconcile: (c) => payments.listReconciliations(c),
    };
    const hrSide = ["leaveQueue", "cover", "staffSheet", "contracts", "payroll"];
    const allowed: Record<string, string[]> = {
      "sunrise.owner": Object.keys(probes),
      "sunrise.hr": hrSide,
      "sunrise.finance": ["invoices", "payments", "reconcile"],
      "sunrise.director": ["cover"],
      "sunrise.registrar": [],
      dara: [],
      "sunrise.student": [],
      "sunrise.guardian": [],
    };
    for (const [who, may] of Object.entries(allowed)) {
      const c = await as(who);
      for (const [name, p] of Object.entries(probes)) expect(await codeOf(p(c)), `${who} → ${name}`).toBe(may.includes(name) ? "ok" : "forbidden");
    }
    // The cashier bills a learner without access to the student record.
    const cashier = await as("sunrise.finance");
    const learner = await personByNumber(S, "S-001");
    expect(await codeOf(getStudent(cashier, learner))).toBe("not_found");
    expect(Object.keys((await fees.getLearnerAccount(cashier, learner)).student).sort()).toEqual(["campus_id", "campus_name", "display_name", "local_name", "person_id", "status", "student_number"]);
  });

  it("a workspace connection reads no phase 3 rows of another institution, even without a filter", async () => {
    const [sunrise] = await systemQuery<{ id: string }>("select id from institutions where slug=$1", [S]);
    const [mekong] = await systemQuery<{ id: string }>("select id from institutions where slug='mekong-demo'");
    for (const table of TABLES) {
      const seen = async (inst: string) => (await tenantTx({ institutionId: inst, userId: null }, (tx) => tx.query<{ institution_id: string }>(`select distinct institution_id from ${table}`))).rows.map((r) => r.institution_id);
      expect(await seen(sunrise.id), table).toEqual([sunrise.id]);
      expect(await seen(mekong.id), table).toEqual([]);
    }
    // Direct ids from the first institution mean nothing in the second.
    const owner = await demoCtx("mekong.owner", "mekong-demo");
    await systemQuery("update institutions set modules = modules || '{\"fees\": true, \"leave\": true, \"contracts\": true, \"payroll\": true}'::jsonb where id=$1", [mekong.id]);
    const on = (await loadWorkspaceCtx(await demoUser("mekong.owner"), "mekong-demo", { today: TODAY }))!;
    expect(on.personId).toBe(owner.personId);
    const id = async (table: string) => (await systemQuery<{ id: string }>(`select id from ${table} where institution_id=$1 limit 1`, [sunrise.id]))[0].id;
    expect(await codeOf(fees.getInvoice(on, await id("invoices")))).toBe("not_found");
    expect(await codeOf(payments.getReceipt(on, await id("payments")))).toBe("not_found");
    expect(await codeOf(payments.reversePayment(on, await id("payments"), { reason: "x" }))).toBe("not_found");
    expect(await codeOf(leave.getLeaveRequest(on, await id("leave_requests")))).toBe("not_found");
    expect(await codeOf(contracts.getContract(on, await id("employment_contracts")))).toBe("not_found");
    expect(await codeOf(payroll.getRun(on, await id("payroll_runs")))).toBe("not_found");
  });

  it("access ends when the reason for it ends", async () => {
    const director = await as("sunrise.director");
    const learner = await personByNumber(S, "S-001");
    const guardian = await as("sunrise.guardian");
    const { invoices, receipts } = await payments.portalFees(guardian, learner);
    expect(invoices.length).toBeGreaterThan(0);
    await revokeGuardianLink(director, guardian.guardianOf[0].linkId);
    const after = await as("sunrise.guardian").catch(() => null);
    if (after) {
      expect(await codeOf(payments.portalFees(after, learner))).toBe("not_found");
      expect(await codeOf(payments.getReceipt(after, receipts[0].id))).toBe("not_found");
      expect(await codeOf(fees.getInvoice(after, invoices[0].id))).toBe("not_found");
    }
    // Offboarding the cashier ends finance access; what they recorded stays under their name.
    const owner = await as("sunrise.owner");
    const cashier = await as("sunrise.finance");
    await offboardEmployee(owner, cashier.personId, { reason: "left" });
    expect(await loadWorkspaceCtx(await demoUser("sunrise.finance"), S, { today: TODAY })).toBeNull();
    expect((await payments.getReceipt(owner, receipts[0].id)).snapshot.cashierName).toBe("Ratha Demo");
  });
});
