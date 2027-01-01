// Paying an invoice by KHQR (migration 0010).
//
//  1. A learner or guardian asks for a code for one invoice and an exact amount.
//  2. They pay in their bank app. The money goes straight to the institution's account.
//  3. TamDan asks Bakong about that code. Only its answer counts: nobody can report a payment as made.
//  4. The payment is recorded like any other, with a receipt, in one transaction with this row.
//
// Awkward cases, all covered by tests/online-payments.test.ts:
//  - The browser is closed: the background worker keeps asking until check_until.
//  - Two checks at once: the row is locked, and one bank reference can be used once.
//  - The invoice was paid at the desk meanwhile: the money goes to the learner's other open invoices,
//    or, if too little is owed, waits as "review" for the finance office. It is never dropped.
//  - Wrong account, currency or amount in the answer: "review", never a receipt.
import { z } from "zod";
import { many, one, systemQuery, tenantTx, type Queryable } from "../db";
import { AppError, conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, INSTITUTION_COLUMNS, loadPlanState, moduleEnabled, moduleWritable, type InstitutionRow, type WorkspaceCtx } from "../access/context";
import { appUrl } from "../auth/mail";
import { rateLimit } from "../auth/rate-limit";
import { audit } from "./audit";
import { invoiceBalances, type InvoiceBalance } from "./finance-core";
import { recordPaymentTx } from "./payments";
import { checkerFor, paymentRules, providerFor, TEST_ACCOUNT, type CheckResult, type PaymentChecker } from "./khqr-provider";
import { isKhqrCurrency, KHQR_LIMITS, KHQR_TEXT, makeKhqr } from "@/lib/khqr";
import { BAKONG_ACCOUNT } from "@/lib/khqr-account";
import { parseMoney } from "@/lib/money";
import { todayInTz } from "@/lib/dates";
import type { Permission } from "@/lib/permissions";

const CODE_MINUTES = 10;
/** Banks can report late. After this the code is given up. */
const LATE_HOURS = 24;
const ASK_EVERY_MS = 3_000;

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}
const uuid = z.string().uuid();
const isUuid = (s: string) => uuid.safeParse(s).success;

// ───────────── The institution's receiving account ─────────────

export interface KhqrSettings {
  enabled: boolean;
  account: string | null;
  name: string | null;
  city: string | null;
  merchantId: string | null;
  bank: string | null;
}
async function readSettings(tx: Queryable): Promise<KhqrSettings> {
  const r = await one<{ khqr_enabled: boolean; khqr_account: string | null; khqr_name: string | null; khqr_city: string | null; khqr_merchant_id: string | null; khqr_bank: string | null }>(
    tx,
    "select khqr_enabled, khqr_account, khqr_name, khqr_city, khqr_merchant_id, khqr_bank from finance_settings",
  );
  return { enabled: r?.khqr_enabled ?? false, account: r?.khqr_account ?? null, name: r?.khqr_name ?? null, city: r?.khqr_city ?? null, merchantId: r?.khqr_merchant_id ?? null, bank: r?.khqr_bank ?? null };
}

/** live: real payments. test: nothing real happens. unavailable: this server has no payment connection. */
export type KhqrMode = "live" | "test" | "unavailable";
export const khqrMode = (ctx: WorkspaceCtx): KhqrMode => ({ bakong: "live", simulated: "test", none: "unavailable" })[providerFor(ctx.institution) ?? "none"] as KhqrMode;

export async function getKhqrSettings(ctx: WorkspaceCtx): Promise<KhqrSettings & { mode: KhqrMode }> {
  assertModule(ctx, "fees");
  assertCan(ctx, "finance.view");
  return { ...(await ctxTx(ctx, readSettings)), mode: khqrMode(ctx) };
}

const short = (max: number) =>
  z
    .string()
    .trim()
    .max(max, "khqr.error.tooLong")
    .refine((s) => s === "" || KHQR_TEXT.test(s), "khqr.error.latin")
    .transform((s) => s || null);
const settingsSchema = z
  .object({
    enabled: z.boolean(),
    account: short(KHQR_LIMITS.account).refine((v) => v === null || BAKONG_ACCOUNT.test(v), "khqr.error.account"),
    name: short(KHQR_LIMITS.name),
    city: short(KHQR_LIMITS.city),
    merchantId: short(KHQR_LIMITS.merchantId),
    bank: short(KHQR_LIMITS.bank),
  })
  .superRefine((d, c) => {
    const need = (k: "account" | "name" | "merchantId" | "bank") => d[k] === null && c.addIssue({ code: "custom", path: [k], message: "v.required" });
    if (d.enabled) {
      need("account");
      need("name");
    }
    if (d.merchantId || d.bank) {
      need("merchantId");
      need("bank");
    }
  });

/**
 * Owner only: whoever changes this account decides where families' money goes. Every owner is told by
 * email, so a change made with a stolen session doesn't stay unnoticed.
 */
export async function saveKhqrSettings(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "fees");
  assertCan(ctx, "ownership.manage");
  const d = parse(settingsSchema, input);
  await ctxTx(ctx, async (tx) => {
    const cur = await readSettings(tx);
    const fields = (["enabled", "account", "name", "city", "merchantId", "bank"] as const).filter((k) => cur[k] !== d[k]);
    if (!fields.length) return;
    await tx.query(
      `insert into finance_settings (institution_id, khqr_enabled, khqr_account, khqr_name, khqr_city, khqr_merchant_id, khqr_bank, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (institution_id) do update set khqr_enabled=excluded.khqr_enabled, khqr_account=excluded.khqr_account, khqr_name=excluded.khqr_name, khqr_city=excluded.khqr_city,
         khqr_merchant_id=excluded.khqr_merchant_id, khqr_bank=excluded.khqr_bank, updated_by=excluded.updated_by, updated_at=now()`,
      [ctx.institution.id, d.enabled, d.account, d.name, d.city, d.merchantId, d.bank, ctx.user.id],
    );
    await audit(tx, ctx.institution.id, "finance.khqr_updated", "institution", ctx.institution.id, { fields });
  });
  const owners = await systemQuery<{ email: string }>(
    `select distinct lower(u.email) as email from role_grants g join memberships m on m.id=g.membership_id join users u on u.id=m.user_id
      where g.institution_id=$1 and g.role='owner' and g.revoked_at is null and m.status='active'`,
    [ctx.institution.id],
  );
  // SIMULATED MAIL, like src/server/auth/mail.ts.
  for (const o of owners)
    await systemQuery("insert into dev_outbox (to_email, subject, body, link) values ($1,'mail.khqrChanged.subject','mail.khqrChanged.body',$2)", [o.email, appUrl(`/w/${ctx.institution.slug}/finance/settings`)]);
}

// ───────────── Asking for a code ─────────────

export interface PayableInvoice {
  id: string;
  number: string;
  description: string;
  currency: string;
  balance_minor: number;
  /** What is due next or overdue; null when the whole balance is. */
  due_minor: number | null;
  due_on: string | null;
}

/** What is due up to and including the first open instalment. */
function nextDue(i: InvoiceBalance): { minor: number; on: string } | null {
  let covered = i.paid_minor + i.credits_minor - i.charges_minor;
  for (const s of i.installments) {
    covered -= s.amountMinor;
    if (covered < 0) return { minor: Math.min(-covered, i.balance_minor), on: s.dueDate };
  }
  return null;
}

/** The learner, or a guardian whose link shows fees. Finance staff have no reason to open a code. */
function familyAccess(ctx: WorkspaceCtx, personId: string): void {
  const own = ctx.isStudent && ctx.personId === personId;
  if (!own && !ctx.guardianOf.some((g) => g.studentPersonId === personId && g.canViewFees)) throw notFound();
}

/** Invoices this learner or guardian can pay here now, and how. Empty when paying here isn't possible. */
export async function payable(ctx: WorkspaceCtx, personId: string): Promise<{ mode: KhqrMode | "off"; invoices: PayableInvoice[]; max?: Partial<Record<string, number>> }> {
  assertModule(ctx, "fees");
  const mode = khqrMode(ctx);
  const max = mode === "live" ? paymentRules().max : null;
  return ctxTx(ctx, async (tx) => {
    familyAccess(ctx, personId);
    const s = await readSettings(tx);
    if (!s.enabled || mode === "unavailable" || !moduleWritable(ctx, "fees")) return { mode: "off", invoices: [] };
    const open = (await invoiceBalances(tx, ctx, "i.person_id=$1", [personId])).filter((i) => i.status === "issued" && i.balance_minor > 0 && isKhqrCurrency(i.currency));
    return {
      mode,
      ...(max ? { max } : {}),
      invoices: open
        .filter((i) => !max || max[i.currency as keyof typeof max])
        .map((i) => {
          const due = nextDue(i);
          const part = due && due.minor < i.balance_minor;
          return { id: i.id, number: i.number, description: i.description, currency: i.currency, balance_minor: i.balance_minor, due_minor: part ? due.minor : null, due_on: due?.on ?? null };
        })
        .sort((a, b) => (a.due_on ?? "9").localeCompare(b.due_on ?? "9")),
    };
  });
}

const startSchema = z.object({ personId: uuid, invoiceId: uuid, amount: z.string().trim().min(1, "v.required").max(20), requestKey: z.string().min(8).max(100) });

/** Make a code. The same open request gets the code it already has. */
export async function startOnlinePayment(ctx: WorkspaceCtx, input: unknown, now = new Date()): Promise<{ id: string }> {
  assertModule(ctx, "fees");
  const d = parse(startSchema, input);
  const provider = providerFor(ctx.institution);
  if (!provider) throw forbidden("khqr.error.unavailable");
  await rateLimit(`khqr:${ctx.user.id}`, 30, 600);
  try {
    return await ctxTx(ctx, async (tx) => {
      familyAccess(ctx, d.personId);
      const s = await readSettings(tx);
      if (!s.enabled || !s.account || !s.name) throw forbidden("khqr.error.unavailable");
      const again = await one<{ id: string }>(tx, "select id from online_payments where request_key=$1 and created_by=$2", [d.requestKey, ctx.user.id]);
      if (again) return again;
      const [inv] = await invoiceBalances(tx, ctx, "i.id=$1 and i.person_id=$2", [d.invoiceId, d.personId]);
      if (!inv) throw notFound();
      if (inv.status !== "issued" || inv.balance_minor <= 0) throw conflict("khqr.error.nothingOwed");
      if (!isKhqrCurrency(inv.currency)) throw conflict("khqr.error.currency");
      const amountMinor = parseMoney(d.amount, inv.currency);
      if (!amountMinor || (inv.currency === "KHR" && amountMinor % 100 !== 0)) throw invalid({ amount: "v.amount" });
      if (amountMinor > inv.balance_minor) throw invalid({ amount: "khqr.error.tooMuch" });
      const { max } = paymentRules();
      if (provider === "bakong" && max && amountMinor > (max[inv.currency] ?? 0)) throw invalid({ amount: "khqr.error.overLimit" });
      const open = await one<{ id: string }>(tx, "select id from online_payments where invoice_id=$1 and amount_minor=$2 and provider=$3 and status='waiting' and expires_at > $4::timestamptz + interval '1 minute' order by created_at desc limit 1", [
        inv.id,
        amountMinor,
        provider,
        now,
      ]);
      if (open) return open;
      const expires = now.getTime() + CODE_MINUTES * 60_000;
      const test = provider === "simulated";
      const account = test ? TEST_ACCOUNT : s.account;
      const { qr, md5 } = makeKhqr({
        account,
        merchantId: test ? null : s.merchantId,
        bank: test ? null : s.bank,
        name: s.name,
        city: s.city ?? "Phnom Penh",
        currency: inv.currency,
        amountMinor,
        // The invoice number and nothing about the learner: it shows in the payer's bank statement.
        billNumber: inv.number,
        createdAt: now.getTime(),
        expiresAt: expires,
      });
      const r = await one<{ id: string }>(
        tx,
        `insert into online_payments (institution_id, person_id, invoice_id, currency, amount_minor, provider, account, qr, md5, expires_at, check_until, request_key, created_by, next_check_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
        [ctx.institution.id, d.personId, inv.id, inv.currency, amountMinor, provider, account, qr, md5, new Date(expires), new Date(expires + LATE_HOURS * 3_600_000), d.requestKey, ctx.user.id, now],
      );
      await audit(tx, ctx.institution.id, "payment.online_started", "invoice", inv.id, { onlinePaymentId: r!.id });
      return r!;
    });
  } catch (e) {
    // Two presses in the same millisecond make the same code.
    if (isUniqueViolation(e)) throw conflict("error.changedMeanwhile");
    throw e;
  }
}

export interface OnlinePaymentView {
  id: string;
  person_id: string;
  invoice_number: string;
  currency: string;
  amount_minor: number;
  test: boolean;
  /** Shown while waiting only. */
  qr: string | null;
  receiver: string;
  expires_at: Date;
  /** late: the code can't be used any more, but a payment made just before is still looked for. */
  state: "waiting" | "late" | "paid" | "review" | "resolved" | "expired";
  payment_id: string | null;
}

export async function getOnlinePayment(ctx: WorkspaceCtx, id: string, now = new Date()): Promise<OnlinePaymentView> {
  assertModule(ctx, "fees");
  if (!isUuid(id)) throw notFound();
  return ctxTx(ctx, async (tx) => {
    const p = await one<{ id: string; person_id: string; number: string; currency: string; amount_minor: number; provider: string; qr: string; expires_at: Date; status: Exclude<OnlinePaymentView["state"], "late">; payment_id: string | null }>(
      tx,
      `select o.id, o.person_id, i.number, o.currency, o.amount_minor, o.provider, o.qr, o.expires_at, o.status, o.payment_id
         from online_payments o join invoices i on i.id=o.invoice_id where o.id=$1`,
      [id],
    );
    if (!p) throw notFound();
    familyAccess(ctx, p.person_id);
    const late = p.status === "waiting" && new Date(p.expires_at) <= now;
    return {
      id: p.id,
      person_id: p.person_id,
      invoice_number: p.number,
      currency: p.currency,
      amount_minor: p.amount_minor,
      test: p.provider === "simulated",
      qr: p.status === "waiting" && !late ? p.qr : null,
      receiver: (await readSettings(tx)).name ?? ctx.institution.name,
      expires_at: p.expires_at,
      state: late ? "late" : p.status,
      payment_id: p.payment_id,
    };
  });
}

/** Ask now, for the page that is showing the code. The answer comes from Bakong, never from the page. */
export async function checkOnlinePayment(ctx: WorkspaceCtx, id: string): Promise<OnlinePaymentView> {
  await getOnlinePayment(ctx, id); // access
  await refresh(id);
  return getOnlinePayment(ctx, id);
}

/** Test codes only: stands in for the bank app. Real codes and real institutions on a live server never get here. */
export async function pretendToPay(ctx: WorkspaceCtx, id: string): Promise<void> {
  const p = await getOnlinePayment(ctx, id);
  if (!p.test || providerFor(ctx.institution) !== "simulated") throw forbidden();
  if (p.state !== "waiting") throw conflict("khqr.error.codeEnded");
  await ctxTx(ctx, (tx) => tx.query("update online_payments set test_paid_at=now() where id=$1 and provider='simulated' and status='waiting'", [id]));
}

// ───────────── Checking and recording ─────────────

interface Row {
  id: string;
  institution_id: string;
  person_id: string;
  invoice_id: string;
  currency: string;
  amount_minor: number;
  provider: PaymentChecker["name"];
  account: string;
  md5: string;
  created_by: string;
  expires_at: Date;
  check_until: Date;
  test_paid_at: Date | null;
}
const ROW = "id, institution_id, person_id, invoice_id, currency, amount_minor, provider, account, md5, created_by, expires_at, check_until, test_paid_at";

/** Ask about one code, at most every few seconds, whoever asks. */
async function refresh(id: string, now = new Date(), checker?: PaymentChecker): Promise<void> {
  const [p] = await systemQuery<Row>(
    `update online_payments set last_checked_at=$2 where id=$1 and status='waiting' and (last_checked_at is null or last_checked_at <= $3) returning ${ROW}`,
    [id, now, new Date(now.getTime() - ASK_EVERY_MS)],
  );
  if (p) await ask(p, now, checker);
}

async function ask(p: Row, now: Date, checker = checkerFor(p.provider)): Promise<void> {
  const r: CheckResult = checker ? await checker.check(p) : { state: "unknown", problem: "not_configured" };
  if (r.state === "paid") return settle(p, r);
  if (r.state === "unknown") console.error("[khqr] check failed:", r.problem);
  // "expired" only after a clear "not paid". Without an answer the question stays open.
  const over = r.state === "waiting" && now >= new Date(p.check_until);
  const wait = now < new Date(p.expires_at) ? 15_000 : 5 * 60_000;
  await systemQuery("update online_payments set status=case when $3 then 'expired' else status end, next_check_at=$2 where id=$1 and status='waiting'", [p.id, new Date(now.getTime() + wait), over]);
}

/** The finance office's rights for one institution, for recording what the bank confirmed. */
async function bankCtx(institutionId: string, payerUserId: string): Promise<WorkspaceCtx> {
  const [institution] = await systemQuery<InstitutionRow>(`select ${INSTITUTION_COLUMNS} from institutions where id=$1`, [institutionId]);
  const perms: Permission[] = ["finance.view", "payments.record"];
  return {
    user: { id: payerUserId, email: "", displayName: "KHQR", verified: true },
    institution: { ...institution, modules: { ...institution.modules, fees: true } },
    membershipId: "",
    joinedAt: null,
    personId: "",
    grants: [],
    roles: new Set(),
    perms: new Set(perms),
    scope: new Map(perms.map((x) => [x, null])),
    teachingSectionIds: [],
    guardianOf: [],
    isStudent: false,
    isEmployee: false,
    isRouteStaff: false,
    helpTopicIds: [],
    plan: await tenantTx({ institutionId, userId: null }, (tx) => loadPlanState(tx, institutionId)),
    today: todayInTz(institution.timezone),
  };
}

type Paid = Extract<CheckResult, { state: "paid" }>;

async function settle(p: Row, r: Paid): Promise<void> {
  const ctx = await bankCtx(p.institution_id, p.created_by);
  const lock = (tx: Queryable) => one<{ status: string }>(tx, "select status from online_payments where id=$1 for update", [p.id]);
  const received = [r.reference, r.from, r.amountMinor, r.currency];

  let reason: string | null =
    r.to.toLowerCase() !== p.account.toLowerCase() ? "account" : r.currency !== p.currency ? "currency" : r.amountMinor !== p.amount_minor ? "amount" : null;
  if (!reason)
    try {
      await ctxTx(ctx, async (tx) => {
        if ((await lock(tx))?.status !== "waiting") return;
        const payment = await recordPaymentTx(tx, ctx, {
          personId: p.person_id,
          currency: p.currency,
          amountMinor: p.amount_minor,
          method: "khqr",
          receivedOn: ctx.today,
          payerName: null,
          reference: r.reference,
          note: null,
          allocations: await splitFor(tx, ctx, p),
          requestKey: `khqr-${p.id}`,
        });
        await tx.query(
          "update online_payments set status='paid', payment_id=$2, received_at=now(), bank_reference=$3, payer_account=$4, received_minor=$5, received_currency=$6 where id=$1",
          [p.id, payment.id, ...received],
        );
      });
      return;
    } catch (e) {
      if (isUniqueViolation(e, "online_payments_bank_reference")) reason = "reference_used";
      else if (e instanceof AppError) reason = REVIEW[e.messageKey] ?? "not_recorded";
      else throw e; // a technical fault: the row still waits and is tried again
    }
  // The money is in the school's account. A person decides what it was for.
  await tenantTx({ institutionId: p.institution_id, userId: null }, async (tx) => {
    if ((await lock(tx))?.status !== "waiting") return;
    await tx.query(
      `update online_payments set status='review', review_reason=$2, received_at=now(), bank_reference=$3, payer_account=$4, received_minor=$5, received_currency=$6 where id=$1`,
      [p.id, reason, reason === "reference_used" ? null : r.reference, r.from, r.amountMinor, r.currency],
    );
    await audit(tx, p.institution_id, "payment.online_review", "online_payment", p.id, { reason }, p.created_by);
  });
}
const REVIEW: Record<string, string> = { "khqr.error.nothingOwed": "less_owed", "error.planReadOnly": "read_only", "error.planModule": "read_only" };

/** The invoice that was chosen first, then the learner's other open ones, oldest due date first. */
async function splitFor(tx: Queryable, ctx: WorkspaceCtx, p: Row): Promise<{ invoiceId: string; amountMinor: number }[]> {
  await tx.query("select id from invoices where person_id=$1 and currency=$2 order by id for update", [p.person_id, p.currency]);
  const open = (await invoiceBalances(tx, ctx, "i.person_id=$1 and i.currency=$2", [p.person_id, p.currency])).filter((i) => i.status === "issued" && i.balance_minor > 0);
  const due = (i: InvoiceBalance) => nextDue(i)?.on ?? "9";
  open.sort((a, b) => Number(b.id === p.invoice_id) - Number(a.id === p.invoice_id) || due(a).localeCompare(due(b)) || a.id.localeCompare(b.id));
  let left = p.amount_minor;
  const out: { invoiceId: string; amountMinor: number }[] = [];
  for (const i of open) {
    const amountMinor = Math.min(left, i.balance_minor);
    if (amountMinor <= 0) break;
    out.push({ invoiceId: i.id, amountMinor });
    left -= amountMinor;
  }
  if (left > 0) throw conflict("khqr.error.nothingOwed");
  return out.sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
}

/** For the background worker: codes whose page was closed, and late reports. Safe to run several times at once. */
export async function checkWaitingPayments(opts: { now?: Date; limit?: number; checker?: PaymentChecker } = {}): Promise<number> {
  const now = opts.now ?? new Date();
  const due = await systemQuery<Row>(
    `update online_payments set last_checked_at=$1, next_check_at=$1::timestamptz + interval '1 minute' where id in (
       select id from online_payments where status='waiting' and next_check_at <= $1 order by next_check_at limit $2 for update skip locked) returning ${ROW}`,
    [now, opts.limit ?? 20],
  );
  for (const p of due) {
    try {
      await ask(p, now, opts.checker ?? undefined);
    } catch (e) {
      console.error("[khqr] payment not recorded yet:", (e as Error)?.name);
    }
  }
  return due.length;
}

// ───────────── The finance office ─────────────

export const ONLINE_FILTERS = ["review", "waiting", "paid", "all"] as const;
export type OnlineFilter = (typeof ONLINE_FILTERS)[number];
export interface OnlinePaymentRow {
  id: string;
  person_id: string;
  learner_name: string;
  student_number: string;
  invoice_id: string;
  invoice_number: string;
  currency: string;
  amount_minor: number;
  test: boolean;
  status: "waiting" | "paid" | "review" | "resolved" | "expired";
  created_at: Date;
  received_at: Date | null;
  received_minor: number | null;
  received_currency: string | null;
  bank_reference: string | null;
  payer_account: string | null;
  payment_id: string | null;
  review_reason: string | null;
  resolution_note: string | null;
}
const PAGE = 50;

export async function listOnlinePayments(ctx: WorkspaceCtx, f: { filter?: OnlineFilter; page?: number } = {}) {
  assertModule(ctx, "fees");
  assertCan(ctx, "finance.view");
  const page = Math.max(1, Math.floor(f.page || 1));
  const rows = await ctxTx(ctx, (tx) =>
    many<OnlinePaymentRow & { total: number }>(
      tx,
      `select o.id, o.person_id, p.display_name as learner_name, sp.student_number, o.invoice_id, i.number as invoice_number, o.currency, o.amount_minor, o.provider='simulated' as test, o.status,
              o.created_at, o.received_at, o.received_minor, o.received_currency, o.bank_reference, o.payer_account, o.payment_id, o.review_reason, o.resolution_note, count(*) over ()::int as total
         from online_payments o join people p on p.id=o.person_id join student_profiles sp on sp.person_id=o.person_id join invoices i on i.id=o.invoice_id
        where ($1::uuid[] is null or sp.campus_id = any($1)) and ($2 = 'all' or o.status=$2) order by o.created_at desc, o.id limit ${PAGE} offset $3`,
      [campusScope(ctx, "finance.view"), f.filter ?? "review", (page - 1) * PAGE],
    ),
  );
  return { rows: rows.map(({ total: _, ...r }) => r), total: rows[0]?.total ?? 0, page, pageSize: PAGE };
}

/** How many received payments wait for a decision. 0 for people without finance rights. */
export async function reviewCount(ctx: WorkspaceCtx): Promise<number> {
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view")) return 0;
  return (await listOnlinePayments(ctx, { filter: "review" })).total;
}

async function forReview(tx: Queryable, ctx: WorkspaceCtx, id: string): Promise<Row & { status: string; bank_reference: string | null; review_reason: string | null }> {
  const p = isUuid(id)
    ? await one<Row & { status: string; bank_reference: string | null; review_reason: string | null }>(
        tx,
        `select ${ROW.split(", ").map((c) => `o.${c}`).join(", ")}, o.status, o.bank_reference, o.review_reason from online_payments o join student_profiles sp on sp.person_id=o.person_id
          where o.id=$1 and ($2::uuid[] is null or sp.campus_id = any($2)) for update of o`,
        [id, campusScope(ctx, "payments.record")],
      )
    : null;
  if (!p) throw notFound();
  if (p.status !== "review") throw conflict("khqr.error.notInReview");
  return p;
}

/** Record a received payment after all, for example once the missing invoice was issued. */
export async function retryReview(ctx: WorkspaceCtx, id: string): Promise<{ paymentId: string }> {
  assertModule(ctx, "fees");
  assertCan(ctx, "finance.view");
  assertCan(ctx, "payments.record");
  return ctxTx(ctx, async (tx) => {
    const p = await forReview(tx, ctx, id);
    // Wrong account, currency or amount can't become right by trying again.
    if (!["less_owed", "read_only", "not_recorded"].includes(p.review_reason ?? "") || !p.bank_reference) throw conflict("khqr.error.cantRetry");
    const payment = await recordPaymentTx(tx, ctx, {
      personId: p.person_id,
      currency: p.currency,
      amountMinor: p.amount_minor,
      method: "khqr",
      receivedOn: ctx.today,
      payerName: null,
      reference: p.bank_reference,
      note: null,
      allocations: await splitFor(tx, ctx, p),
      requestKey: `khqr-${p.id}`,
    });
    await tx.query("update online_payments set status='paid', payment_id=$2, review_reason=null where id=$1", [id, payment.id]);
    return { paymentId: payment.id };
  });
}

/** Close a review that was dealt with outside TamDan, for example money given back. The note says how. */
export async function resolveReview(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "fees");
  assertCan(ctx, "finance.view");
  assertCan(ctx, "payments.record");
  const d = parse(z.object({ id: uuid, note: z.string().trim().min(3, "v.required").max(500) }), input);
  await ctxTx(ctx, async (tx) => {
    await forReview(tx, ctx, d.id);
    await tx.query("update online_payments set status='resolved', resolution_note=$2, resolved_by=$3, resolved_at=now() where id=$1", [d.id, d.note, ctx.user.id]);
    await audit(tx, ctx.institution.id, "payment.online_resolved", "online_payment", d.id, {});
  });
}
