// P3-4: payments, receipts, reversals, reconciliation and the fees portal.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { billingStudent, insertInvoice, invoiceBalances } from "@/server/services/finance-core";
import {
  closeReconciliation,
  feeLearners,
  findBillingStudents,
  getReceipt,
  getReconciliation,
  invoiceLearner,
  listPayments,
  listReconciliations,
  openInvoices,
  parseSignedMoney,
  paymentsCsv,
  portalFees,
  previewPayment,
  receivedByWeek,
  reconciliationItems,
  recordPayment,
  reversePayment,
} from "@/server/services/payments";
import { addGuardianLink, createStudent, setGuardianVisibility } from "@/server/services/students";
import { seedPayments } from "@/server/dev/seed-payments";
import { defaultSplit } from "@/app/w/[slug]/finance/payments/split";
import en from "../messages/en/payments.json";
import km from "../messages/km/payments.json";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";

const TODAY = "2026-12-21";
const SLUG = "alpha-pay";
let owner: WorkspaceCtx;
let cashier: WorkspaceCtx;
let north: WorkspaceCtx; // finance officer limited to the North campus
let other: WorkspaceCtx; // another institution
let main: string;
let northCampus: string;
let otherStudent: string;
let n = 0;

const key = () => `test-${randomUUID()}`;

async function member(user: UserRow, institutionId: string, role: string, campusId: string | null = null, personId?: string) {
  const person = personId ?? (await systemQuery<{ id: string }>("insert into people (institution_id, display_name) values ($1,$2) returning id", [institutionId, user.display_name]))[0].id;
  await systemQuery("update people set user_id=$2 where id=$1", [person, user.id]);
  const [m] = await systemQuery<{ id: string }>("insert into memberships (institution_id, user_id, person_id) values ($1,$2,$3) returning id", [institutionId, user.id, person]);
  await systemQuery("insert into role_grants (institution_id, membership_id, role, campus_id, source) values ($1,$2,$3,$4,'manual')", [institutionId, m.id, role, campusId]);
  return person;
}

const student = async (ctx: WorkspaceCtx, campusId: string, name = `Learner ${++n}`) =>
  (await createStudent(ctx, { studentNumber: `P-${String(++n).padStart(3, "0")}`, displayName: name, campusId, birthDate: "2014-01-01" })).personId;

const invoice = (ctx: WorkspaceCtx, personId: string, amount: number, o: { currency?: string; due?: string } = {}) =>
  ctxTx(ctx, async (tx) =>
    insertInvoice(tx, ctx, {
      student: await billingStudent(tx, ctx, personId),
      description: "Term fees",
      currency: o.currency ?? "USD",
      lines: [{ kind: "charge", description: "Tuition", amountMinor: amount, awardId: null }],
      installments: [{ dueDate: o.due ?? "2026-12-01", amountMinor: amount }],
      issuedOn: "2026-11-01",
    }),
  );

type Over = Partial<Record<"currency" | "method" | "receivedOn" | "payerName" | "reference" | "note" | "requestKey", string>>;
const body = (personId: string, amount: string, split: [string, string][], o: Over = {}) => ({
  personId,
  currency: "USD",
  amount,
  method: "cash",
  receivedOn: "2026-12-20",
  allocations: split.map(([invoiceId, a]) => ({ invoiceId, amount: a })),
  requestKey: key(),
  ...o,
});
const balance = async (ctx: WorkspaceCtx, id: string) => (await ctxTx(ctx, (tx) => invoiceBalances(tx, ctx, "i.id=$1", [id])))[0];
const count = async (institutionId: string) => (await systemQuery<{ n: number }>("select count(*)::int as n from payments where institution_id=$1", [institutionId]))[0].n;

beforeAll(async () => {
  await freshDb();
  const ua = await makeUser("Owner A");
  const ub = await makeUser("Owner B");
  await makeInstitution(ua, SLUG);
  await makeInstitution(ub, "beta-pay");
  await systemQuery(`update institutions set modules = modules || '{"fees": true}'`);
  owner = await ctxFor(ua, SLUG, TODAY);
  other = await ctxFor(ub, "beta-pay", TODAY);
  main = (await listCampuses(owner))[0].id;
  await addCampus(owner, "North");
  northCampus = (await listCampuses(owner)).find((c) => c.name === "North")!.id;
  const uc = await makeUser("Cashier One");
  await member(uc, owner.institution.id, "finance_officer");
  cashier = await ctxFor(uc, SLUG, TODAY);
  const un = await makeUser("Cashier North");
  await member(un, owner.institution.id, "finance_officer", northCampus);
  north = await ctxFor(un, SLUG, TODAY);
  otherStudent = await student(other, (await listCampuses(other))[0].id);
});

describe("recording a payment", () => {
  it("records a partial payment and issues a receipt showing the remaining balance", async () => {
    const s = await student(owner, main, "Outcome Learner");
    const inv = await invoice(owner, s, 30000);
    await systemQuery("insert into finance_settings (institution_id, receipt_note) values ($1,'Keep this receipt.')", [owner.institution.id]);

    const input = body(s, "120.00", [[inv.id, "120.00"]], { payerName: "A Payer", note: "internal" });
    expect(await previewPayment(cashier, input)).toMatchObject({ amountMinor: 12000, remainingMinor: 18000, duplicates: [], learnerName: "Outcome Learner" });
    expect(await count(owner.institution.id)).toBe(0);

    const first = await recordPayment(cashier, input);
    expect(first).toMatchObject({ receiptNumber: "RCT-000001", replayed: false });
    const receipt = await getReceipt(cashier, first.id);
    expect(receipt.snapshot).toEqual({
      version: 1,
      institutionName: "Test alpha-pay",
      learnerName: "Outcome Learner",
      learnerLocalName: null,
      learnerNumber: expect.any(String),
      payerName: "A Payer",
      method: "cash",
      reference: null,
      cashierName: "Cashier One",
      receivedOn: "2026-12-20",
      currency: "USD",
      amountMinor: 12000,
      invoices: [{ invoiceId: inv.id, number: inv.number, description: "Term fees", totalMinor: 30000, paidBeforeMinor: 0, thisPaymentMinor: 12000, balanceAfterMinor: 18000 }],
      remainingMinor: 18000,
      receiptNote: "Keep this receipt.",
    });
    expect(await balance(cashier, inv.id)).toMatchObject({ balance_minor: 18000, state: "partly_paid" });

    const second = await recordPayment(cashier, body(s, "180.00", [[inv.id, "180.00"]]));
    expect((await getReceipt(cashier, second.id)).snapshot).toMatchObject({ remainingMinor: 0, invoices: [{ paidBeforeMinor: 12000, balanceAfterMinor: 0 }] });
    expect(await balance(cashier, inv.id)).toMatchObject({ balance_minor: 0, state: "paid" });

    // The first receipt is a record of its moment: later payments, names and settings don't change it.
    await systemQuery("update people set display_name='Renamed' where id=$1", [s]);
    await systemQuery("update finance_settings set receipt_note='New note' where institution_id=$1", [owner.institution.id]);
    expect((await getReceipt(cashier, first.id)).snapshot).toEqual(receipt.snapshot);
    expect((await openInvoices(cashier, s)).currencies).toEqual([]);
  });

  it("splits across two invoices and shows the total still owed", async () => {
    const s = await student(owner, main);
    const later = await invoice(owner, s, 20000, { due: "2027-01-10" });
    const older = await invoice(owner, s, 10000, { due: "2026-11-10" });
    const open = (await openInvoices(cashier, s)).currencies;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ currency: "USD", balanceMinor: 30000, overdueMinor: 10000 });
    expect(open[0].invoices.map((i) => i.id)).toEqual([older.id, later.id]);
    const p = await recordPayment(cashier, body(s, "150.00", [[later.id, "50.00"], [older.id, "100.00"]]));
    const snap = (await getReceipt(cashier, p.id)).snapshot;
    expect(snap.invoices.map((i) => [i.number, i.thisPaymentMinor, i.balanceAfterMinor])).toEqual([
      [older.number, 10000, 0],
      [later.number, 5000, 15000],
    ]);
    expect(snap.remainingMinor).toBe(15000);
  });

  it("applies the oldest due invoice first by default, or the one the cashier came from", () => {
    const list = [{ id: "a", balanceMinor: 100 }, { id: "b", balanceMinor: 200 }];
    expect([...defaultSplit(150, list).parts]).toEqual([["a", 100], ["b", 50]]);
    expect([...defaultSplit(250, list, "b").parts]).toEqual([["b", 200], ["a", 50]]);
    expect(defaultSplit(350, list).unassigned).toBe(50);
    expect(defaultSplit(0, list).parts.size).toBe(0);
  });

  it("includes later credits and extra charges in the invoice total", async () => {
    const s = await student(owner, main);
    const inv = await invoice(owner, s, 10000);
    for (const [num, kind, amount] of [["ADJ-T1", "credit", 3000], ["ADJ-T2", "charge", 500]] as const)
      await systemQuery("insert into invoice_adjustments (institution_id, number, invoice_id, kind, amount_minor, reason, adjusted_on, created_by) values ($1,$2,$3,$4,$5,'test','2026-12-01',$6)", [
        owner.institution.id,
        num,
        inv.id,
        kind,
        amount,
        owner.user.id,
      ]);
    await expectCode(recordPayment(cashier, body(s, "75.01", [[inv.id, "75.01"]])), "validation");
    const p = await recordPayment(cashier, body(s, "75.00", [[inv.id, "75.00"]]));
    expect((await getReceipt(cashier, p.id)).snapshot).toMatchObject({ remainingMinor: 0, invoices: [{ totalMinor: 7500, balanceAfterMinor: 0 }] });
  });

  it("refuses overpayment, a wrong split and unusable input, and writes nothing", async () => {
    const s = await student(owner, main);
    const i1 = await invoice(owner, s, 10000);
    const i2 = await invoice(owner, s, 5000);
    const before = await count(owner.institution.id);
    const fails = async (input: unknown, field: string, message?: string) => {
      const e = (await expectCode(recordPayment(cashier, input), "validation")) as { fields: Record<string, string> };
      expect(Object.keys(e.fields)).toContain(field);
      if (message) expect(e.fields[field]).toBe(message);
    };
    await fails(body(s, "150.01", [[i1.id, "100.00"], [i2.id, "50.01"]]), "amount", "payments.error.overpayTotal");
    await fails(body(s, "110.00", [[i1.id, "110.00"]]), `allocations.${i1.id}`, "payments.error.overpay");
    await fails(body(s, "100.00", [[i1.id, "99.99"]]), "allocations", "payments.error.splitMismatch");
    await fails(body(s, "50.00", [[i1.id, "50.00"], [i2.id, "0.01"]]), "allocations", "payments.error.splitMismatch");
    await fails(body(s, "50.00", []), "allocations", "payments.error.noInvoice");
    await fails(body(s, "50.00", [[i1.id, "25.00"], [i1.id, "25.00"]]), `allocations.${i1.id}`);
    for (const bad of ["0", "-5", "1.234", "1,5", "abc", ""]) await fails(body(s, bad, [[i1.id, "1.00"]]), "amount");
    await fails(body(s, "5.00", [[i1.id, "5.00"]], { receivedOn: "2026-12-22" }), "receivedOn", "payments.error.futureDate");
    await fails(body(s, "5.00", [[i1.id, "5.00"]], { receivedOn: "2026-02-31" }), "receivedOn");
    await fails(body(s, "5.00", [[i1.id, "5.00"]], { method: "bank_transfer" }), "reference", "payments.error.referenceRequired");
    await fails(body(s, "5.00", [[i1.id, "5.00"]], { method: "cheque", reference: "  " }), "reference");
    await fails(body(s, "5.00", [[i1.id, "5.00"]], { method: "crypto" }), "method");
    expect(await count(owner.institution.id)).toBe(before);
    expect(await balance(cashier, i1.id)).toMatchObject({ balance_minor: 10000 });
  });

  it("refuses the second of two payments that together exceed the balance", async () => {
    const s = await student(owner, main);
    const inv = await invoice(owner, s, 10000);
    const [a, b] = await Promise.allSettled([recordPayment(cashier, body(s, "60.00", [[inv.id, "60.00"]])), recordPayment(owner, body(s, "60.00", [[inv.id, "60.00"]]))]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(await balance(cashier, inv.id)).toMatchObject({ balance_minor: 4000 });
  });

  it("returns the first receipt for a retry and refuses the same key with other content", async () => {
    const s = await student(owner, main);
    const inv = await invoice(owner, s, 10000);
    const input = body(s, "100.00", [[inv.id, "100.00"]], { reference: "R-1" });
    const [a, b] = await Promise.all([recordPayment(cashier, input), recordPayment(cashier, input)]);
    expect(b.id).toBe(a.id);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    // Even after the invoice is settled, and whatever form the amount takes.
    expect(await recordPayment(cashier, { ...input, amount: "100" })).toMatchObject({ id: a.id, receiptNumber: a.receiptNumber, replayed: true });
    for (const change of [
      { amount: "90.00", allocations: [{ invoiceId: inv.id, amount: "90.00" }] },
      { reference: "R-2" },
      { method: "other" },
      { receivedOn: "2026-12-19" },
      { payerName: "X" },
    ])
      expect(await expectCode(recordPayment(cashier, { ...input, ...change }), "conflict")).toMatchObject({ messageKey: "payments.error.keyReused" });
    await expectCode(recordPayment(owner, input), "conflict");
    expect(await expectCode(previewPayment(cashier, input), "conflict")).toMatchObject({ data: { paymentId: a.id } });
    expect(await systemQuery("select 1 from payments where person_id=$1", [s])).toHaveLength(1);
  });

  it("warns about likely duplicates without blocking them", async () => {
    const s = await student(owner, main);
    const inv = await invoice(owner, s, 10000);
    const first = await recordPayment(cashier, body(s, "20.00", [[inv.id, "20.00"]], { method: "bank_transfer", reference: "TRF-9" }));
    const same = await previewPayment(cashier, body(s, "20.00", [[inv.id, "20.00"]], { method: "bank_transfer", reference: "TRF-10" }));
    expect(same.duplicates).toMatchObject([{ receiptNumber: first.receiptNumber, reason: "amount" }]);
    const ref = body(s, "5.00", [[inv.id, "5.00"]], { reference: "trf-9" });
    expect((await previewPayment(cashier, ref)).duplicates).toMatchObject([{ reason: "reference" }]);
    expect((await previewPayment(cashier, body(s, "21.00", [[inv.id, "21.00"]]))).duplicates).toEqual([]);
    await recordPayment(cashier, body(s, "20.00", [[inv.id, "20.00"]], { method: "bank_transfer", reference: "TRF-9" }));
    // A reversed payment is not a duplicate.
    await reversePayment(cashier, first.id, { reason: "duplicate" });
    expect((await previewPayment(cashier, ref)).duplicates).toHaveLength(1);
  });

  it("refuses a void invoice, another learner's invoice and mixed currencies", async () => {
    const s = await student(owner, main);
    const s2 = await student(owner, main);
    const usd = await invoice(owner, s, 10000);
    const khr = await invoice(owner, s, 4000000, { currency: "KHR" });
    const foreign = await invoice(owner, s2, 10000);
    const voided = await invoice(owner, s, 5000);
    await systemQuery("update invoices set status='void', voided_by=$2, voided_at=now(), void_reason='test' where id=$1", [voided.id, owner.user.id]);
    expect(await expectCode(recordPayment(cashier, body(s, "10.00", [[voided.id, "10.00"]])), "conflict")).toMatchObject({ messageKey: "payments.error.invoiceVoid" });
    await expectCode(recordPayment(cashier, body(s, "10.00", [[foreign.id, "10.00"]])), "not_found");
    await expectCode(recordPayment(cashier, body(s, "10.00", [[usd.id, "5.00"], [khr.id, "5.00"]])), "validation");
    const open = (await openInvoices(cashier, s)).currencies;
    expect(open.map((c) => [c.currency, c.balanceMinor])).toEqual([["KHR", 4000000], ["USD", 10000]]);
    // The remaining balance counts one currency only.
    const p = await recordPayment(cashier, body(s, "40.00", [[usd.id, "40.00"]]));
    expect((await getReceipt(cashier, p.id)).snapshot.remainingMinor).toBe(6000);
    const k = await recordPayment(cashier, body(s, "10000", [[khr.id, "10000"]], { currency: "KHR" }));
    expect((await getReceipt(cashier, k.id)).snapshot).toMatchObject({ currency: "KHR", remainingMinor: 3000000 });
  });
});

describe("reversal", () => {
  it("reverses once, restores the balance and keeps the original receipt", async () => {
    const s = await student(owner, main);
    const i1 = await invoice(owner, s, 10000);
    const i2 = await invoice(owner, s, 5000);
    const p = await recordPayment(cashier, body(s, "120.00", [[i1.id, "100.00"], [i2.id, "20.00"]], { note: "staff note" }));
    const before = await getReceipt(cashier, p.id);
    expect(before.canReverse).toBe(true);
    await expectCode(reversePayment(cashier, p.id, { reason: "  " }), "validation");
    const r = await reversePayment(cashier, p.id, { reason: "typed wrong" });
    expect(r).toMatchObject({ number: expect.stringMatching(/^REV-\d{6}$/), replayed: false });
    expect(await balance(cashier, i1.id)).toMatchObject({ balance_minor: 10000, paid_minor: 0, state: "unpaid" });
    expect(await balance(cashier, i2.id)).toMatchObject({ balance_minor: 5000 });
    expect(await reversePayment(cashier, p.id, { reason: "typed wrong" })).toEqual({ number: r.number, replayed: true });
    await expectCode(reversePayment(cashier, p.id, { reason: "again" }), "conflict");
    await expectCode(reversePayment(owner, p.id, { reason: "typed wrong" }), "conflict");
    const after = await getReceipt(cashier, p.id);
    expect(after.snapshot).toEqual(before.snapshot);
    expect(after).toMatchObject({ note: "staff note", canReverse: false, reversal: { number: r.number, reversedOn: TODAY, reason: "typed wrong" } });
    // The balance can be paid again.
    await recordPayment(cashier, body(s, "150.00", [[i1.id, "100.00"], [i2.id, "50.00"]]));
  });

  it("keeps names, reasons, notes and amounts out of the audit log", async () => {
    const rows = await systemQuery<{ action: string; details: Record<string, unknown> }>("select action, details from audit_events where institution_id=$1 and action like 'payment.%'", [
      owner.institution.id,
    ]);
    expect(new Set(rows.map((r) => r.action))).toEqual(new Set(["payment.recorded", "payment.reversed"]));
    for (const r of rows) for (const k of Object.keys(r.details)) expect(["receiptNumber", "method", "invoiceIds", "reversalNumber"]).toContain(k);
  });
});

describe("list and export", () => {
  it("filters, totals per currency and method, and exports safely", async () => {
    const s = await student(owner, main, "=Formula Learner");
    const usd = await invoice(owner, s, 100000);
    const khr = await invoice(owner, s, 40000000, { currency: "KHR" });
    const on = { receivedOn: "2026-10-05" };
    await recordPayment(cashier, body(s, "1,000.00", [[usd.id, "1,000.00"]], { ...on, payerName: "+855 payer" }));
    const k = await recordPayment(cashier, body(s, "150000", [[khr.id, "150000"]], { ...on, currency: "KHR", method: "mobile_wallet" }));
    await reversePayment(cashier, k.id, { reason: "wrong learner" });
    const f = { from: "2026-10-01", to: "2026-10-31" };
    const all = await listPayments(cashier, f);
    expect(all.total).toBe(2);
    expect(all.totals).toEqual([
      { currency: "KHR", method: "mobile_wallet", payments: 1, received_minor: 15000000, reversals: 1, reversed_minor: 15000000 },
      { currency: "USD", method: "cash", payments: 1, received_minor: 100000, reversals: 0, reversed_minor: 0 },
    ]);
    expect((await listPayments(cashier, { ...f, state: "reversed" })).rows.map((r) => r.id)).toEqual([k.id]);
    expect((await listPayments(cashier, { ...f, method: "cash" })).total).toBe(1);
    expect((await listPayments(cashier, { ...f, q: k.receiptNumber.toLowerCase() })).total).toBe(1);
    expect((await listPayments(cashier, { ...f, q: "formula" })).total).toBe(2);
    expect((await listPayments(cashier, { ...f, q: "%" })).total).toBe(0);
    await expectCode(listPayments(cashier, { from: "2026-10-31", to: "2026-10-01" }), "validation");

    const { csv, filename } = await paymentsCsv(cashier, f);
    expect(filename).toBe("payments-2026-10-01-to-2026-10-31.csv");
    expect(csv.startsWith("\uFEFFreceipt_number,")).toBe(true);
    expect(csv.trim().split("\r\n")).toHaveLength(3);
    expect(csv).toContain("'=Formula Learner");
    expect(csv).toContain("'+855 payer");
    expect(csv).toContain(",USD,1000.00,recorded,");
    expect(csv).toMatch(/,KHR,150000\.00,reversed,REV-\d+,2026-12-21,150000\.00/);
    const [a] = await systemQuery<{ details: object }>("select details from audit_events where institution_id=$1 and action='export.payments'", [owner.institution.id]);
    expect(a.details).toEqual({ from: f.from, to: f.to, method: null, state: null, searched: false, rows: 2 });
  });

  it("finds learners by name or number with billing details only", async () => {
    await student(owner, main, "Findable Person");
    const [hit] = await findBillingStudents(cashier, "findable");
    expect(Object.keys(hit).sort()).toEqual(["campus_id", "campus_name", "display_name", "local_name", "person_id", "status", "student_number"]);
    expect(await findBillingStudents(cashier, "f")).toEqual([]);
    expect(await findBillingStudents(cashier, "__")).toEqual([]);
    expect(await findBillingStudents(north, "findable")).toEqual([]);
  });
});

describe("reconciliation", () => {
  // Its own institution, so expected amounts are exact.
  let ctx: WorkspaceCtx;
  let s: string;
  let inv: string;
  const scope = (o: object = {}) => ({ method: "cash", currency: "USD", campusId: "", from: "2026-12-20", to: TODAY, ...o });
  const refs = (items: { kind: string; id: string }[]) => items.map(({ kind, id }) => ({ kind, id }));
  const pay = (amount: string, o: Over = {}) => recordPayment(ctx, body(s, amount, [[inv, amount]], o));

  beforeAll(async () => {
    const u = await makeUser("Owner R");
    await makeInstitution(u, "gamma-pay");
    await systemQuery(`update institutions set modules = modules || '{"fees": true}' where slug='gamma-pay'`);
    ctx = await ctxFor(u, "gamma-pay", TODAY);
    s = await student(ctx, (await listCampuses(ctx))[0].id);
    inv = (await invoice(ctx, s, 1000000)).id;
  });

  it("closes with exact figures and refuses the same items twice", async () => {
    await pay("100.00");
    const early = await pay("50.00", { receivedOn: "2026-12-10" });
    await pay("30.00", { method: "other" });
    const mistake = await pay("7.00");
    await reversePayment(ctx, mistake.id, { reason: "mistake" });
    const { items, expectedMinor } = await reconciliationItems(ctx, scope());
    // A payment reversed before reconciling shows as two items that cancel out.
    expect(items.map((i) => i.amount_minor).sort((a, b) => a - b)).toEqual([-700, 700, 5000, 10000]);
    expect(expectedMinor).toBe(15000);

    // The early payment isn't on the count sheet: leave it out.
    const ticked = items.filter((i) => i.id !== early.id);
    const input = { ...scope(), items: refs(ticked), leftOut: refs(items.filter((i) => i.id === early.id)), expectedMinor: 10000, counted: "100.00", requestKey: key() };
    const done = await closeReconciliation(ctx, input);
    expect(done).toMatchObject({ number: "REC-000001", replayed: false });
    expect(await getReconciliation(ctx, done.id)).toMatchObject({ expected_minor: 10000, counted_minor: 10000, difference_minor: 0, campus_name: null, items: { length: 3 } });
    expect(await closeReconciliation(ctx, input)).toEqual({ ...done, replayed: true });
    await expectCode(closeReconciliation(ctx, { ...input, counted: "99.00", note: "x" }), "conflict");
    expect(await expectCode(closeReconciliation(ctx, { ...input, requestKey: key() }), "conflict")).toMatchObject({ messageKey: "payments.error.itemsChanged" });
    // The item left out is still there.
    expect((await reconciliationItems(ctx, scope())).items.map((i) => i.id)).toEqual([early.id]);
  });

  it("needs a note for a difference and refuses a stale expected amount", async () => {
    const { items } = await reconciliationItems(ctx, scope());
    const input = { ...scope(), items: refs(items), leftOut: [], expectedMinor: 5000, counted: "48.50", requestKey: key() };
    expect(await expectCode(closeReconciliation(ctx, input), "validation")).toMatchObject({ fields: { note: "payments.error.noteRequired" } });
    await expectCode(closeReconciliation(ctx, { ...input, expectedMinor: 4850 }), "conflict");
    await expectCode(closeReconciliation(ctx, { ...input, items: [] }), "validation");
    await expectCode(closeReconciliation(ctx, { ...input, counted: "x" }), "validation");
    await expectCode(closeReconciliation(ctx, { ...input, to: "2026-12-22" }), "validation");
    const r = await closeReconciliation(ctx, { ...input, note: "1.50 short in the drawer", statementReference: "Sheet 2" });
    // Failed attempts leave no gap in the numbers.
    expect(r.number).toBe("REC-000002");
    expect(await getReconciliation(ctx, r.id)).toMatchObject({ difference_minor: -150, note: "1.50 short in the drawer", statement_reference: "Sheet 2" });
    expect((await listReconciliations(ctx)).rows.map((x) => x.number)).toEqual(["REC-000002", "REC-000001"]);
  });

  it("carries a reversal made after reconciling into the next one", async () => {
    const p = await pay("20.00");
    const before = (await reconciliationItems(ctx, scope())).items;
    await closeReconciliation(ctx, { ...scope(), items: refs(before), leftOut: [], expectedMinor: 2000, counted: "20", requestKey: key() });
    await reversePayment(ctx, p.id, { reason: "returned" });
    const { items } = await reconciliationItems(ctx, scope());
    expect(items).toMatchObject([{ kind: "reversal", amount_minor: -2000, payment_id: p.id }]);
    const r = await closeReconciliation(ctx, { ...scope(), items: refs(items), leftOut: [], expectedMinor: -2000, counted: "-20.00", requestKey: key() });
    expect(await getReconciliation(ctx, r.id)).toMatchObject({ expected_minor: -2000, counted_minor: -2000, items: [{ kind: "reversal" }] });
    expect((await reconciliationItems(ctx, scope())).items).toEqual([]);
  });

  it("refuses to close when a ticked payment was reversed meanwhile, but not for new payments", async () => {
    const p = await pay("40.00");
    const { items } = await reconciliationItems(ctx, scope());
    await reversePayment(ctx, p.id, { reason: "late" });
    const input = { ...scope(), items: refs(items), leftOut: [], expectedMinor: 4000, counted: "40", requestKey: key() };
    await expectCode(closeReconciliation(ctx, input), "conflict");
    const now = (await reconciliationItems(ctx, scope())).items;
    await pay("5.00", { note: "arrived while counting" });
    await closeReconciliation(ctx, { ...input, items: refs(now), expectedMinor: 0, counted: "0" });
    expect((await reconciliationItems(ctx, scope())).items.map((i) => i.amount_minor)).toEqual([500]);
  });

  it("keeps methods and currencies apart", async () => {
    const khr = await invoice(ctx, s, 40000000, { currency: "KHR" });
    await recordPayment(ctx, body(s, "9000", [[khr.id, "9000"]], { currency: "KHR" }));
    expect((await reconciliationItems(ctx, scope({ currency: "KHR" }))).expectedMinor).toBe(900000);
    expect((await reconciliationItems(ctx, scope())).expectedMinor).toBe(500);
    expect((await reconciliationItems(ctx, scope({ method: "other" }))).expectedMinor).toBe(3000);
    // A USD item can't be slipped into a KHR reconciliation.
    const usd = (await reconciliationItems(ctx, scope())).items;
    await expectCode(closeReconciliation(ctx, { ...scope({ currency: "KHR" }), items: refs(usd), leftOut: [], expectedMinor: 500, counted: "5", requestKey: key() }), "conflict");
  });

  it("reads signed statement amounts exactly", () => {
    expect(parseSignedMoney("-1,250.50", "USD")).toBe(-125050);
    expect(parseSignedMoney("\u22125", "USD")).toBe(-500);
    expect(Object.is(parseSignedMoney("-0", "USD"), 0)).toBe(true);
    expect(parseSignedMoney("--5", "USD")).toBeNull();
  });
});

describe("access", () => {
  it("refuses directors, registrars, teachers and HR everywhere", async () => {
    const s = await student(owner, main);
    const inv = await invoice(owner, s, 10000);
    const p = await recordPayment(cashier, body(s, "10.00", [[inv.id, "10.00"]]));
    const f = { from: "2026-12-01", to: TODAY };
    for (const role of ["director", "registrar", "teacher", "hr_officer", "staff"]) {
      const u = await makeUser(`Role ${role}`);
      await member(u, owner.institution.id, role);
      const c = await ctxFor(u, SLUG, TODAY);
      await expectCode(listPayments(c, f), "forbidden");
      await expectCode(paymentsCsv(c, f), "forbidden");
      await expectCode(findBillingStudents(c, "learner"), "forbidden");
      await expectCode(openInvoices(c, s), "forbidden");
      await expectCode(previewPayment(c, body(s, "1.00", [[inv.id, "1.00"]])), "forbidden");
      await expectCode(recordPayment(c, body(s, "1.00", [[inv.id, "1.00"]])), "forbidden");
      await expectCode(reversePayment(c, p.id, { reason: "x" }), "forbidden");
      await expectCode(reconciliationItems(c, { method: "cash", currency: "USD", ...f }), "forbidden");
      await expectCode(listReconciliations(c), "forbidden");
      await expectCode(getReceipt(c, p.id), "not_found");
      await expectCode(portalFees(c, s), "not_found");
      expect(await feeLearners(c)).toEqual([]);
    }
  });

  it("limits a campus cashier to their campus", async () => {
    const sMain = await student(owner, main);
    const sNorth = await student(owner, northCampus);
    const iMain = await invoice(owner, sMain, 10000);
    const iNorth = await invoice(owner, sNorth, 10000);
    const card = { method: "card_terminal" };
    const pMain = await recordPayment(cashier, body(sMain, "10.00", [[iMain.id, "10.00"]], card));
    await expectCode(openInvoices(north, sMain), "not_found");
    await expectCode(invoiceLearner(north, iMain.id), "not_found");
    expect(await invoiceLearner(north, iNorth.id)).toBe(sNorth);
    await expectCode(recordPayment(north, body(sMain, "1.00", [[iMain.id, "1.00"]])), "not_found");
    await expectCode(getReceipt(north, pMain.id), "not_found");
    await expectCode(reversePayment(north, pMain.id, { reason: "x" }), "not_found");
    const pNorth = await recordPayment(north, body(sNorth, "10.00", [[iNorth.id, "10.00"]], card));
    expect((await listPayments(north, { from: "2026-12-01", to: TODAY })).rows.map((r) => r.id)).toEqual([pNorth.id]);
    // With one campus, "all" means that campus; other campuses and institution-wide records stay out of reach.
    const q = { ...card, currency: "USD", campusId: "", from: "2026-12-01", to: TODAY };
    const mine = await reconciliationItems(north, q);
    expect(mine.scope.campusId).toBe(northCampus);
    expect(mine.items.map((i) => i.id)).toEqual([pNorth.id]);
    await expectCode(reconciliationItems(north, { ...q, campusId: main }), "not_found");
    const close = (ctx: WorkspaceCtx, id: string) => closeReconciliation(ctx, { ...q, items: [{ kind: "payment", id }], leftOut: [], expectedMinor: 1000, counted: "10", requestKey: key() });
    const wide = await close(owner, pMain.id);
    await expectCode(getReconciliation(north, wide.id), "not_found");
    expect((await listReconciliations(north)).rows).toEqual([]);
    const own = await close(north, pNorth.id);
    expect(await getReconciliation(north, own.id)).toMatchObject({ campus_name: "North" });
  });

  it("keeps institutions apart", async () => {
    const s = await student(owner, main);
    const inv = await invoice(owner, s, 10000);
    const p = await recordPayment(cashier, body(s, "10.00", [[inv.id, "10.00"]]));
    await expectCode(getReceipt(other, p.id), "not_found");
    await expectCode(getReceipt(cashier, "not-an-id"), "not_found");
    await expectCode(reversePayment(other, p.id, { reason: "x" }), "not_found");
    await expectCode(openInvoices(other, s), "not_found");
    await expectCode(recordPayment(other, body(s, "1.00", [[inv.id, "1.00"]])), "not_found");
    await expectCode(recordPayment(other, body(otherStudent, "1.00", [[inv.id, "1.00"]])), "not_found");
    await expectCode(portalFees(other, s), "not_found");
    expect((await listPayments(other, { from: "2026-01-01", to: TODAY })).total).toBe(0);
    const q = { method: "cash", currency: "USD", campusId: "", from: "2026-12-01", to: TODAY };
    expect((await reconciliationItems(other, q)).items).toEqual([]);
    await expectCode(reconciliationItems(other, { ...q, campusId: main }), "not_found");
    await expectCode(closeReconciliation(other, { ...q, items: [{ kind: "payment", id: p.id }], leftOut: [], expectedMinor: 1000, counted: "10", requestKey: key() }), "conflict");
  });

  it("shows a learner and a guardian only what they may see", async () => {
    const s = await student(owner, main, "Portal Learner");
    const sibling = await student(owner, main);
    const inv = await ctxTx(owner, async (tx) =>
      insertInvoice(tx, owner, {
        student: await billingStudent(tx, owner, s),
        description: "Year fees",
        currency: "USD",
        lines: [{ kind: "charge", description: "Tuition", amountMinor: 30000, awardId: null }],
        installments: [
          { dueDate: "2026-12-01", amountMinor: 10000 },
          { dueDate: "2027-02-01", amountMinor: 20000 },
        ],
        issuedOn: "2026-11-01",
      }),
    );
    await invoice(owner, s, 100000, { currency: "KHR", due: "2027-03-01" });
    const p = await recordPayment(cashier, body(s, "60.00", [[inv.id, "60.00"]], { note: "secret note" }));
    const p2 = await recordPayment(cashier, body(s, "1.00", [[inv.id, "1.00"]]));
    await reversePayment(cashier, p2.id, { reason: "secret reason" });
    await systemQuery("update finance_settings set payment_instructions='Pay at the office.' where institution_id=$1", [owner.institution.id]);

    const us = await makeUser("Portal Learner");
    await member(us, owner.institution.id, "student", null, s);
    const learner = await ctxFor(us, SLUG, TODAY);
    const fees = await portalFees(learner, s);
    expect(fees.owed).toEqual([
      { currency: "KHR", balanceMinor: 100000, overdueMinor: 0, next: { dueDate: "2027-03-01", amountMinor: 100000 } },
      { currency: "USD", balanceMinor: 24000, overdueMinor: 4000, next: { dueDate: "2027-02-01", amountMinor: 20000 } },
    ]);
    expect(fees).toMatchObject({ instructions: "Pay at the office.", invoices: { length: 2 }, receipts: { length: 2 } });
    expect(JSON.stringify(fees)).not.toContain("secret");
    expect(await getReceipt(learner, p.id)).toMatchObject({ access: "self", note: null, canReverse: false });
    expect((await getReceipt(learner, p2.id)).reversal).toMatchObject({ reason: null, reversedOn: TODAY });
    expect((await feeLearners(learner)).map((l) => l.person_id)).toEqual([s]);
    await expectCode(portalFees(learner, sibling), "not_found");
    await expectCode(listPayments(learner, { from: "2026-12-01", to: TODAY }), "forbidden");

    const ug = await makeUser("Portal Guardian");
    const link = await addGuardianLink(owner, { studentPersonId: s, name: "Portal Guardian", email: ug.email, canViewFees: false });
    await addGuardianLink(owner, { studentPersonId: sibling, guardianPersonId: link.guardianPersonId, canViewFees: false });
    await member(ug, owner.institution.id, "guardian", null, link.guardianPersonId);
    let g = await ctxFor(ug, SLUG, TODAY);
    expect(await feeLearners(g)).toEqual([]);
    await expectCode(portalFees(g, s), "not_found");
    await expectCode(getReceipt(g, p.id), "not_found");
    await setGuardianVisibility(owner, link.id, "fees", true);
    g = await ctxFor(ug, SLUG, TODAY);
    expect((await feeLearners(g)).map((l) => l.person_id)).toEqual([s]);
    expect(await getReceipt(g, p.id)).toMatchObject({ access: "guardian", note: null });
    await expectCode(portalFees(g, sibling), "not_found");
    await setGuardianVisibility(owner, link.id, "fees", false);
    await expectCode(getReceipt(await ctxFor(ug, SLUG, TODAY), p.id), "not_found");
  });

  it("closes everything when the module is off", async () => {
    const off: WorkspaceCtx = { ...owner, institution: { ...owner.institution, modules: { ...owner.institution.modules, fees: false } } };
    const id = randomUUID();
    const f = { from: "2026-12-01", to: TODAY };
    for (const call of [
      () => findBillingStudents(off, "learner"),
      () => openInvoices(off, id),
      () => invoiceLearner(off, id),
      () => previewPayment(off, {}),
      () => recordPayment(off, {}),
      () => getReceipt(off, id),
      () => reversePayment(off, id, { reason: "x" }),
      () => listPayments(off, f),
      () => paymentsCsv(off, f),
      () => reconciliationItems(off, {}),
      () => closeReconciliation(off, {}),
      () => listReconciliations(off),
      () => getReconciliation(off, id),
      () => feeLearners(off),
      () => portalFees(off, id),
    ])
      expect(await expectCode(call(), "forbidden")).toMatchObject({ messageKey: "error.moduleDisabled" });
  });
});

describe("demo seed and messages", () => {
  it("seeds once with synthetic, exact figures", async () => {
    const u = await makeUser("Owner S");
    await makeInstitution(u, "delta-pay");
    await systemQuery(`update institutions set modules = modules || '{"fees": true}' where slug='delta-pay'`);
    const ctx = await ctxFor(u, "delta-pay", TODAY);
    const campus = (await listCampuses(ctx))[0].id;
    const ids = [await student(ctx, campus), await student(ctx, campus), await student(ctx, campus)];
    for (let i = 0; i < 2; i++) await ctxTx(ctx, (tx) => seedPayments(tx, { ctx, learnerPersonIds: ids }));
    const { rows, total } = await listPayments(ctx, { from: "2026-11-01", to: TODAY });
    expect(total).toBe(4);
    const first = rows.find((r) => r.person_id === ids[0])!;
    expect((await getReceipt(ctx, first.id)).snapshot).toMatchObject({ amountMinor: 12000, remainingMinor: 18000 });
    expect(rows.filter((r) => r.reversal_number)).toHaveLength(1);

    // The weekly chart adds up to the list, without the reversed payment.
    const weekly = await receivedByWeek(ctx);
    for (const c of weekly) {
      expect(c.weeks).toHaveLength(8);
      expect(c.weeks.at(-1)).toMatchObject({ from: "2026-12-21", to: "2026-12-27" });
      const listed = rows.filter((r) => r.currency === c.currency && !r.reversal_number);
      expect(c.weeks.reduce((n, w) => n + w.payments, 0)).toBe(listed.length);
      expect(c.weeks.reduce((n, w) => n + w.minor, 0)).toBe(listed.reduce((n, r) => n + r.amount_minor, 0));
    }
    expect(weekly.length).toBeGreaterThan(0);
  });

  it("has a Khmer draft with the same placeholders for every message", () => {
    const flat = (o: object, p = ""): [string, string][] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v] as [string, string]] : flat(v as object, `${p}${k}.`)));
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    const kmMap = new Map(flat(km.payments));
    const enList = flat(en.payments);
    expect([...kmMap.keys()].sort()).toEqual(enList.map(([k]) => k).sort());
    for (const [k, v] of enList) expect(holes(kmMap.get(k)!), k).toBe(holes(v));
  });
});
