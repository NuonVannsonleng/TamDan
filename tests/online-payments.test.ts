import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { expectCode, freshDb } from "./helpers";
import { demoCtx, demoUser, personByNumber, TODAY } from "./acceptance/helpers";
import { seedDemo } from "@/server/dev/seed";
import { systemQuery } from "@/server/db";
import { loadWorkspaceCtx, type WorkspaceCtx } from "@/server/access/context";
import * as online from "@/server/services/online-payments";
import type { CheckResult, PaymentChecker } from "@/server/services/khqr-provider";
import { providerFor } from "@/server/services/khqr-provider";
import { getReceipt, openInvoices, paymentsCsv, recordPayment, reversePayment } from "@/server/services/payments";
import { issueSingle, previewSingle } from "@/server/services/fees";

const S = "sunrise-demo";
const as = (who: string) => demoCtx(who, S, TODAY);
const settings = { enabled: true, account: "sunrise_school@test", name: "Sunrise Demo School", city: "Phnom Penh", merchantId: "", bank: "" };
let learner: string;
let other: string;

/** A fresh USD invoice for the learner. */
async function invoice(amount: string, personId = learner): Promise<{ id: string; number: string }> {
  const fin = await as("sunrise.finance");
  const input = { personId, description: `Test ${randomUUID().slice(0, 6)}`, currency: "USD", items: [{ label: "Fee", amount, scholarshipApplies: false }], installments: [{ dueDate: "2027-02-01", percent: "100" }], awardIds: [], note: "" };
  const p = await previewSingle(fin, input);
  return issueSingle(fin, input, { previewHash: p.hash, requestKey: randomUUID() });
}
const start = async (ctx: WorkspaceCtx, invoiceId: string, amount: string, requestKey = randomUUID(), personId = learner) => (await online.startOnlinePayment(ctx, { personId, invoiceId, amount, requestKey })).id;
const row = async (id: string) => (await systemQuery<Record<string, unknown> & { md5: string; account: string; amount_minor: number; currency: "USD"; status: string; payment_id: string | null; review_reason: string | null }>("select * from online_payments where id=$1", [id]))[0];
const says = (r: CheckResult | ((md5: string) => CheckResult)): PaymentChecker => ({ name: "bakong", check: async (p) => (typeof r === "function" ? r(p.md5) : r) });
/** The bank says this code was paid. */
async function bankPays(id: string, change: Partial<Extract<CheckResult, { state: "paid" }>> = {}) {
  const o = await row(id);
  await systemQuery("update online_payments set next_check_at=now() - interval '1 second' where id=$1", [id]);
  const answer = { state: "paid" as const, reference: `ref-${id}`, to: o.account, from: "payer@bank", currency: o.currency, amountMinor: o.amount_minor, ...change };
  await online.checkWaitingPayments({ checker: says((md5) => (md5 === o.md5 ? answer : { state: "waiting" })) });
  return row(id);
}
const balance = async (invoiceId: string, personId = learner) => (await openInvoices(await as("sunrise.finance"), personId)).currencies.flatMap((c) => c.invoices).find((i) => i.id === invoiceId)?.balance_minor ?? 0;

beforeAll(async () => {
  await freshDb();
  await seedDemo({ today: TODAY });
  learner = await personByNumber(S, "S-001");
  other = await personByNumber(S, "S-002");
  await online.saveKhqrSettings(await as("sunrise.owner"), settings);
});
afterEach(() => vi.unstubAllEnvs());

describe("paying by KHQR", () => {
  it("records the payment and its receipt once the bank confirms it, and only then", async () => {
    const inv = await invoice("180.00");
    const parent = await as("sunrise.guardian");
    const id = await start(parent, inv.id, "100.00");
    const v = await online.getOnlinePayment(parent, id);
    expect(v).toMatchObject({ state: "waiting", amount_minor: 10000, currency: "USD", test: true, invoice_number: inv.number });
    expect(v.qr).toContain("5406100.00");
    expect(v.qr).not.toContain("Chanthy");
    await online.checkWaitingPayments({ checker: says({ state: "waiting" }) });
    expect(await balance(inv.id)).toBe(18000);
    const done = await bankPays(id);
    expect(done).toMatchObject({ status: "paid", bank_reference: `ref-${id}`, payer_account: "payer@bank" });
    expect(await balance(inv.id)).toBe(8000);
    const seen = await online.getOnlinePayment(parent, id);
    expect(seen).toMatchObject({ state: "paid", qr: null, payment_id: done.payment_id });
    const receipt = await getReceipt(parent, done.payment_id!);
    expect(receipt.snapshot).toMatchObject({ method: "khqr", amountMinor: 10000, reference: `ref-${id}`, invoices: [{ number: inv.number, balanceAfterMinor: 8000 }] });
    // The payer's bank account is for the finance office only.
    expect(JSON.stringify([seen, receipt])).not.toContain("payer@bank");
    expect((await paymentsCsv(await as("sunrise.finance"), { from: "2026-01-01", to: "2027-12-31" })).csv).toContain("khqr");
  });

  it("many checks at once, and later ones, never record twice", async () => {
    const inv = await invoice("50.00");
    const id = await start(await as("sunrise.student"), inv.id, "50.00");
    const n = async () => (await systemQuery<{ n: number }>("select count(*)::int as n from payments where method='khqr'"))[0].n;
    const before = await n();
    await Promise.all([bankPays(id), bankPays(id), bankPays(id)]);
    await bankPays(id);
    expect(await n()).toBe(before + 1);
    expect(await balance(inv.id)).toBe(0);
  });

  it("asking twice gives the same code; another amount gives another", async () => {
    const inv = await invoice("40.00");
    const ctx = await as("sunrise.guardian");
    const key = randomUUID();
    const a = await start(ctx, inv.id, "40.00", key);
    expect(await start(ctx, inv.id, "40.00", key)).toBe(a);
    expect(await start(ctx, inv.id, "40.00")).toBe(a);
    expect(await start(ctx, inv.id, "20.00")).not.toBe(a);
    await expectCode(start(ctx, inv.id, "40.01"), "validation");
    for (const bad of ["0", "-5", "abc", "1.234"]) await expectCode(start(ctx, inv.id, bad), "validation");
  });

  it("nobody can report a payment as made: the page only asks", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const inv = await invoice("30.00");
    const id = await start(await as("sunrise.guardian"), inv.id, "30.00");
    expect((await online.checkOnlinePayment(await as("sunrise.guardian"), id)).state).toBe("waiting");
    // Pretending works for a demo school's test code, and leaves a reference that says so.
    await online.pretendToPay(await as("sunrise.guardian"), id);
    await systemQuery("update online_payments set last_checked_at=null where id=$1", [id]);
    expect((await online.checkOnlinePayment(await as("sunrise.guardian"), id)).state).toBe("paid");
    expect((await row(id)).bank_reference).toBe(`TEST-${id}`);
  });
});

describe("when something is off", () => {
  it("paid at the desk meanwhile: the money goes to the learner's other invoice", async () => {
    const [a, b] = [await invoice("60.00"), await invoice("90.00")];
    const id = await start(await as("sunrise.guardian"), a.id, "60.00");
    await recordPayment(await as("sunrise.finance"), { personId: learner, currency: "USD", amount: "60.00", method: "cash", receivedOn: TODAY, payerName: "", reference: "", note: "", allocations: [{ invoiceId: a.id, amount: "60.00" }], requestKey: randomUUID() });
    const total = async () => (await openInvoices(await as("sunrise.finance"), learner)).currencies.filter((c) => c.currency === "USD").flatMap((c) => c.invoices).reduce((n, i) => n + i.balance_minor, 0);
    const before = await total();
    expect((await bankPays(id)).status).toBe("paid");
    expect(await total()).toBe(before - 6000);
    void b;
  });

  it("nothing left to pay: it waits for the finance office and is never lost", async () => {
    const inv = await invoice("25.00", other);
    await systemQuery("update guardian_links set can_view_fees=true where student_person_id=$1", [other]);
    const parent = await as("sunrise.teacher2"); // guardian of S-002
    const id = await start(parent, inv.id, "25.00", randomUUID(), other);
    const fin = await as("sunrise.finance");
    for (const c of (await openInvoices(fin, other)).currencies)
      await recordPayment(fin, { personId: other, currency: c.currency, amount: (c.balanceMinor / 100).toFixed(2), method: "cash", receivedOn: TODAY, payerName: "", reference: "", note: "", allocations: c.invoices.map((i) => ({ invoiceId: i.id, amount: (i.balance_minor / 100).toFixed(2) })), requestKey: randomUUID() });
    expect(await bankPays(id)).toMatchObject({ status: "review", review_reason: "less_owed", payment_id: null });
    expect(await online.reviewCount(fin)).toBe(1);
    expect((await online.getOnlinePayment(parent, id)).state).toBe("review");
    await expectCode(online.retryReview(fin, id), "conflict");
    // A new invoice is issued; the money can be recorded against it now.
    const next = await invoice("25.00", other);
    const { paymentId } = await online.retryReview(fin, id);
    expect(await balance(next.id, other)).toBe(0);
    expect((await row(id)).payment_id).toBe(paymentId);
    expect(await online.reviewCount(fin)).toBe(0);
    await expectCode(online.retryReview(fin, id), "conflict");
  });

  it("a wrong account, amount or currency is never a receipt", async () => {
    const fin = await as("sunrise.finance");
    for (const [change, reason] of [[{ to: "someone_else@bank" }, "account"], [{ amountMinor: 1 }, "amount"], [{ currency: "KHR" as const }, "currency"]] as const) {
      const inv = await invoice("10.00");
      const id = await start(await as("sunrise.guardian"), inv.id, "10.00");
      expect(await bankPays(id, change)).toMatchObject({ status: "review", review_reason: reason });
      expect(await balance(inv.id)).toBe(1000);
      await expectCode(online.retryReview(fin, id), "conflict");
      await expectCode(online.resolveReview(fin, { id, note: "" }), "validation");
      await online.resolveReview(fin, { id, note: "Checked with the bank and given back" });
    }
  });

  it("one bank transfer counts once", async () => {
    const [a, b] = [await invoice("11.00"), await invoice("12.00")];
    const parent = await as("sunrise.guardian");
    const [x, y] = [await start(parent, a.id, "11.00"), await start(parent, b.id, "12.00")];
    await bankPays(x, { reference: "same-reference" });
    expect(await bankPays(y, { reference: "same-reference" })).toMatchObject({ status: "review", review_reason: "reference_used" });
    expect(await balance(b.id)).toBe(1200);
  });

  it("the bank doesn't answer: the question stays open; a clear no ends it after a day", async () => {
    const inv = await invoice("15.00");
    const parent = await as("sunrise.guardian");
    const id = await start(parent, inv.id, "15.00");
    const later = (h: number) => new Date(Date.now() + h * 3_600_000);
    await online.checkWaitingPayments({ now: later(30), checker: says({ state: "unknown", problem: "unreachable" }) });
    expect((await row(id)).status).toBe("waiting");
    expect(await online.getOnlinePayment(parent, id, later(1))).toMatchObject({ state: "late", qr: null });
    await online.checkWaitingPayments({ now: later(31), checker: says({ state: "waiting" }) });
    expect((await row(id)).status).toBe("expired");
  });

  it("the plan has ended: no new codes, but money on its way is kept", async () => {
    const inv = await invoice("22.00");
    const id = await start(await as("sunrise.guardian"), inv.id, "22.00");
    const end = (d: string) => systemQuery("update subscription_periods set ends_on=$1::date where kind='paid' and institution_id=(select id from institutions where slug=$2)", [d, S]);
    const [{ e, s }] = await systemQuery<{ e: string; s: string }>("select ends_on as e, starts_on as s from subscription_periods where kind='paid' and institution_id=(select id from institutions where slug=$1)", [S]);
    await systemQuery("update platform_settings set grace_days=0");
    await end(s);
    expect((await online.payable(await as("sunrise.guardian"), learner)).mode).toBe("off");
    await expectCode(start(await as("sunrise.guardian"), inv.id, "5.00"), "forbidden");
    expect(await bankPays(id)).toMatchObject({ status: "review", review_reason: "read_only" });
    await end(e);
    await systemQuery("update platform_settings set grace_days=14");
    await online.retryReview(await as("sunrise.finance"), id);
    expect(await balance(inv.id)).toBe(0);
  });

  it("a recorded KHQR payment can be reversed like any other", async () => {
    const inv = await invoice("33.00");
    const done = await bankPays(await start(await as("sunrise.guardian"), inv.id, "33.00"));
    await reversePayment(await as("sunrise.finance"), done.payment_id!, { reason: "Paid back by the bank", requestKey: randomUUID() });
    expect(await balance(inv.id)).toBe(3300);
  });
});

describe("who can do what", () => {
  it("only the learner and guardians who may see fees; never another family or school", async () => {
    const inv = await invoice("70.00");
    const id = await start(await as("sunrise.guardian"), inv.id, "70.00");
    expect((await online.getOnlinePayment(await as("sunrise.student"), id)).id).toBe(id);
    for (const who of ["sunrise.teacher2", "sunrise.director", "dara"]) {
      await expectCode(online.getOnlinePayment(await as(who), id), "not_found");
      await expectCode(start(await as(who), inv.id, "70.00"), "not_found");
    }
    await systemQuery(`update institutions set modules = modules || '{"fees": true}'::jsonb where slug='mekong-demo'`);
    await expectCode(online.getOnlinePayment(await demoCtx("mekong.student", "mekong-demo", TODAY), id), "not_found");
    await systemQuery("update guardian_links set can_view_fees=false where student_person_id=$1", [learner]);
    await expectCode(online.getOnlinePayment(await as("sunrise.guardian"), id), "not_found");
    await systemQuery("update guardian_links set can_view_fees=true where student_person_id=$1", [learner]);
    for (const who of ["sunrise.guardian", "sunrise.director", "sunrise.registrar"]) await expectCode(online.listOnlinePayments(await as(who)), "forbidden");
  });

  it("only the owner decides where the money goes, and every owner is told", async () => {
    for (const who of ["sunrise.finance", "sunrise.director"]) await expectCode(online.saveKhqrSettings(await as(who), { ...settings, account: "thief@bank" }), "forbidden");
    const owner = await as("sunrise.owner");
    await systemQuery("delete from dev_outbox");
    await online.saveKhqrSettings(owner, { ...settings, account: "new_account@bank" });
    expect(await systemQuery("select subject from dev_outbox where to_email like 'sunrise.owner%'")).toEqual([{ subject: "mail.khqrChanged.subject" }]);
    const [log] = await systemQuery<{ details: unknown }>("select details from audit_events where action='finance.khqr_updated' order by created_at desc limit 1");
    expect(log.details).toEqual({ fields: ["account"] });
    for (const bad of [{ account: "no-at-sign" }, { account: "" }, { name: "x".repeat(26) }, { merchantId: "123" }]) await expectCode(online.saveKhqrSettings(owner, { ...settings, ...bad }), "validation");
    await online.saveKhqrSettings(owner, settings);
  });

  it("the amount and the code can't be changed afterwards, and a cashier can't enter KHQR by hand", async () => {
    const inv = await invoice("44.00");
    const { ctxTx } = await import("@/server/access/context");
    const id = await start(await as("sunrise.guardian"), inv.id, "44.00");
    const parent = await as("sunrise.guardian");
    for (const set of ["amount_minor=1", "account='thief@bank'", "qr='x'", "invoice_id=id"]) await expect(ctxTx(parent, (tx) => tx.query(`update online_payments set ${set} where id=$1`, [id]))).rejects.toThrow(/permission denied/);
    await expectCode(recordPayment(await as("sunrise.finance"), { personId: learner, currency: "USD", amount: "44.00", method: "khqr", receivedOn: TODAY, payerName: "", reference: "x", note: "", allocations: [{ invoiceId: inv.id, amount: "44.00" }], requestKey: randomUUID() }), "validation");
  });

  it("real schools get real codes only with approval and credentials, and never test codes in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(providerFor(false)).toBeNull();
    expect(providerFor(true)).toBe("simulated");
    vi.stubEnv("TAMDAN_DEV_TOOLS", "1");
    expect(providerFor(false)).toBeNull();
    vi.stubEnv("TAMDAN_PAYMENTS_LIVE", "1");
    expect(providerFor(false)).toBeNull();
    vi.stubEnv("BAKONG_API_URL", "https://bank.example");
    vi.stubEnv("BAKONG_API_TOKEN", "t");
    expect(providerFor(false)).toBe("bakong");
    expect(providerFor(true)).toBe("simulated");
    vi.stubEnv("BAKONG_API_URL", "http://bank.example");
    expect(providerFor(false)).toBeNull();
  });

  it("offers nothing until the owner has turned it on", async () => {
    const owner = await as("sunrise.owner");
    await online.saveKhqrSettings(owner, { ...settings, enabled: false });
    expect(await online.payable(await as("sunrise.guardian"), learner)).toEqual({ mode: "off", invoices: [] });
    await online.saveKhqrSettings(owner, settings);
    const p = await online.payable(await as("sunrise.guardian"), learner);
    expect(p.mode).toBe("test");
    expect(p.invoices.length).toBeGreaterThan(0);
    void loadWorkspaceCtx;
    void demoUser;
  });
});
