import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { expectCode, freshDb } from "./helpers";
import { demoCtx, demoUser, personByNumber, TODAY } from "./acceptance/helpers";
import { seedDemo } from "@/server/dev/seed";
import { systemQuery } from "@/server/db";
import { loadWorkspaceCtx, type WorkspaceCtx } from "@/server/access/context";
import * as online from "@/server/services/online-payments";
import type { CheckResult, PaymentChecker } from "@/server/services/khqr-provider";
import { askBakong, checkerFor, providerFor, tokenEnds } from "@/server/services/khqr-provider";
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

  const real = { is_demo: false, slug: "real-school" };
  const demo = { is_demo: true, slug: S };
  const live = (over: Record<string, string> = {}) => {
    for (const [k, v] of Object.entries({ TAMDAN_PAYMENTS_LIVE: "1", TAMDAN_PAYMENTS_SCHOOLS: "other, Real-School", BAKONG_API_URL: "https://bank.example", BAKONG_API_TOKEN: "t", ...over })) vi.stubEnv(k, v);
  };

  it("real schools get real codes only with approval, credentials and a place on the list, and never test codes in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TAMDAN_DEV_TOOLS", "1");
    expect([providerFor(real), providerFor(demo)]).toEqual([null, "simulated"]);
    live();
    expect([providerFor(real), providerFor({ is_demo: false, slug: "third" }), providerFor(demo)]).toEqual(["bakong", null, "simulated"]);
    live({ TAMDAN_PAYMENTS_SCHOOLS: "*" });
    expect([providerFor({ is_demo: false, slug: "third" }), providerFor({ is_demo: true, slug: "third" })]).toEqual(["bakong", "simulated"]);
    // Each of these alone is enough to have no real codes at all.
    for (const missing of <Record<string, string>[]>[{ TAMDAN_PAYMENTS_LIVE: "" }, { TAMDAN_PAYMENTS_SCHOOLS: "" }, { BAKONG_API_URL: "http://bank.example" }, { BAKONG_API_TOKEN: "" }, { TAMDAN_PAYMENTS_MAX: "1" }, { TAMDAN_PAYMENTS_MAX: "USD:-1" }, { TAMDAN_PAYMENTS_MAX: "USD:1,THB:5" }]) {
      live({ TAMDAN_PAYMENTS_MAX: "", ...missing });
      expect(providerFor(real), JSON.stringify(missing)).toBeNull();
    }
  });

  it("keeps the first real payments small, and still asks about codes of a school taken off the list", async () => {
    const inv = await invoice("50");
    await systemQuery("update institutions set is_demo=false where slug=$1", [S]);
    try {
      live({ TAMDAN_PAYMENTS_SCHOOLS: S, TAMDAN_PAYMENTS_MAX: "USD:1" });
      const guardian = await as("sunrise.guardian");
      expect(await online.payable(guardian, learner)).toMatchObject({ mode: "live", max: { USD: 100 } });
      await expectCode(start(guardian, inv.id, "1.01"), "validation");
      const id = await start(guardian, inv.id, "1.00");
      expect(await row(id)).toMatchObject({ provider: "bakong", account: settings.account, amount_minor: 100 });
      await expectCode(online.pretendToPay(guardian, id), "forbidden");
      live({ TAMDAN_PAYMENTS_SCHOOLS: "other" });
      await expectCode(start(guardian, inv.id, "1.00"), "forbidden");
      expect(checkerFor("bakong")?.name).toBe("bakong");
      live({ TAMDAN_PAYMENTS_LIVE: "" });
      expect(checkerFor("bakong")).toBeNull();
      // A currency without a limit can't be paid while there are limits.
      live({ TAMDAN_PAYMENTS_SCHOOLS: S, TAMDAN_PAYMENTS_MAX: "KHR:4000" });
      expect((await online.payable(guardian, learner)).invoices.filter((i) => i.currency === "USD")).toEqual([]);
      await expectCode(start(guardian, inv.id, "0.50"), "validation");
    } finally {
      await systemQuery("update institutions set is_demo=true where slug=$1", [S]);
    }
  });

  it("the connection can be tried without a payment, and the answer says what is wrong", async () => {
    const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as never;
    expect(await askBakong()).toBe("missing");
    live({ TAMDAN_PAYMENTS_LIVE: "", BAKONG_API_TOKEN: "secret-token" });
    const calls: [string, RequestInit][] = [];
    expect(await askBakong((async (u: string, i: RequestInit) => (calls.push([u, i]), new Response(JSON.stringify({ responseCode: 1, errorCode: 1, data: null })))) as never)).toBe("ok");
    // Only a made-up code goes out.
    expect([calls[0][0], Object.keys(JSON.parse(calls[0][1].body as string))]).toEqual(["https://bank.example/v1/check_transaction_by_md5", ["md5"]]);
    expect(await askBakong(answer(401, {}))).toBe("token");
    expect(await askBakong(answer(200, { responseCode: 1, errorCode: 6 }))).toBe("token");
    expect(await askBakong(answer(429, {}))).toBe("too_many");
    expect(await askBakong(answer(403, {}))).toBe("token");
    expect(await askBakong(answer(200, "<html>"))).toBe("answer");
    expect(await askBakong((async () => Promise.reject(new Error("secret-token"))) as never)).toBe("unreachable");
  });

  it("reads from the token when it ends", () => {
    const jwt = (p: object) => `a.${Buffer.from(JSON.stringify(p)).toString("base64url")}.c`;
    live({ BAKONG_API_TOKEN: jwt({ exp: 1_800_000_000 }) });
    expect(tokenEnds()?.toISOString()).toBe("2027-01-15T08:00:00.000Z");
    for (const bad of ["t", "a.b.c", jwt({}), jwt({ exp: "x" })]) {
      live({ BAKONG_API_TOKEN: bad });
      expect(tokenEnds()).toBeNull();
    }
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
