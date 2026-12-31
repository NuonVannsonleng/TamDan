// Many people at the same moment. On the embedded database these run one after the other; with
// TEST_PG_URL they really overlap, each on its own connection (src/server/db/test-postgres.ts).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import fs from "node:fs";
import { createPostgres, systemQuery } from "@/server/db";
import { migrate } from "@/server/db/migrate";
import { admin, urlOf } from "@/server/db/test-postgres";
import { codeForStep, stepAt } from "@/server/auth/totp";
import { signIn, completeSignIn, type UserRow } from "@/server/services/accounts";
import { listCampuses } from "@/server/services/campuses";
import { billingStudent, insertInvoice, invoiceBalances } from "@/server/services/finance-core";
import { createInstitution } from "@/server/services/institutions";
import { recordPayment } from "@/server/services/payments";
import { createStudent } from "@/server/services/students";
import { confirmTwoStep, startTwoStep } from "@/server/services/two-step";
import { ctxFor, freshDb, makeInstitution, makeUser } from "./helpers";

const CROWD = 25;
const crowd = <T>(f: (i: number) => Promise<T>) => Promise.allSettled(Array.from({ length: CROWD }, (_, i) => f(i)));
const won = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "fulfilled").length;
/** Everyone who lost was told why. A lock timeout or a deadlock would have no message of ours. */
const reasons = (r: PromiseSettledResult<unknown>[]) => [...new Set(r.flatMap((x) => (x.status === "rejected" ? [(x.reason as { messageKey?: string }).messageKey ?? String(x.reason)] : [])))];

let user: UserRow;
let owner: WorkspaceCtx;
let campusId: string;
const learner = async (i: number | string) => (await createStudent(owner, { studentNumber: `C-${i}`, displayName: `Learner ${i}`, campusId })).personId;
const invoice = (personId: string, amountMinor: number) =>
  ctxTx(owner, async (tx) =>
    insertInvoice(tx, owner, {
      student: await billingStudent(tx, owner, personId),
      description: "Term fees",
      currency: "USD",
      lines: [{ kind: "charge", description: "Tuition", amountMinor, awardId: null }],
      installments: [{ dueDate: owner.today, amountMinor }],
      issuedOn: owner.today,
    }),
  );

describe("a crowd at the same moment", () => {
  beforeAll(async () => {
    await freshDb();
    user = await makeUser("Crowd Owner");
    await makeInstitution(user, "crowd");
    await systemQuery(`update institutions set modules = modules || '{"fees": true}'`);
    owner = await ctxFor(user, "crowd");
    campusId = (await listCampuses(owner))[0].id;
  });

  it("can't pay more than an invoice asks, and every receipt has its own number", async () => {
    const person = await learner("pays");
    const inv = await invoice(person, 10_000);
    const r = await crowd(() => recordPayment(owner, { personId: person, currency: "USD", amount: "10.00", method: "cash", receivedOn: owner.today, allocations: [{ invoiceId: inv.id, amount: "10.00" }], requestKey: randomUUID() }));
    expect(won(r)).toBe(10);
    expect(reasons(r)).toHaveLength(1);
    expect(reasons(r)[0]).toMatch(/^(payments|error)\./);
    expect((await ctxTx(owner, (tx) => invoiceBalances(tx, owner, "i.id=$1", [inv.id])))[0].balance_minor).toBe(0);
    const numbers = (await systemQuery<{ receipt_number: string }>("select receipt_number from payments where person_id=$1", [person])).map((x) => x.receipt_number);
    expect(new Set(numbers).size).toBe(10);
  });

  it("gets invoice numbers without a gap or a double", async () => {
    const people = await Promise.all(Array.from({ length: CROWD }, (_, i) => learner(`inv${i}`)));
    expect(won(await Promise.allSettled(people.map((p) => invoice(p, 500))))).toBe(CROWD);
    const n = (await systemQuery<{ number: string }>("select number from invoices where institution_id=$1", [owner.institution.id])).map((x) => Number(/(\d+)$/.exec(x.number)![1])).sort((a, b) => a - b);
    expect(n).toEqual(n.map((_, i) => n[0] + i));
  });

  it("can't take more places than the plan has", async () => {
    const [{ n }] = await systemQuery<{ n: number }>("select count(*)::int as n from student_profiles where institution_id=$1 and status='active'", [owner.institution.id]);
    const limit = async (to: number | null) => {
      await systemQuery("alter table subscription_periods disable trigger keep_issued");
      await systemQuery("update subscription_periods set student_limit=$2 where institution_id=$1", [owner.institution.id, to]);
      await systemQuery("alter table subscription_periods enable trigger keep_issued");
    };
    await limit(n + 7);
    const r = await crowd((i) => learner(`limit${i}`));
    expect([won(r), reasons(r)]).toEqual([7, ["error.planStudentLimit"]]);
    await limit(null);
  });

  it("gives one student number to one student", async () => {
    const r = await crowd(() => learner("same"));
    expect(won(r)).toBe(1);
    expect(reasons(r)).toHaveLength(1);
    expect(reasons(r)[0]).toMatch(/^[a-z]+\./);
  });

  it("makes one school of one form sent many times", async () => {
    const form = { name: "Sent Often", type: "school", country: "Cambodia", language: "en", timezone: "Asia/Phnom_Penh", currency: "USD", slug: "sent-often", creationKey: randomUUID() };
    await crowd(() => createInstitution(user, form));
    expect(await systemQuery("select 1 from institutions where slug='sent-often'")).toHaveLength(1);
  });

  it("can't sign in twice with one code", async () => {
    const u = await makeUser("One Code");
    const { secret } = await startTwoStep(u, "correct-horse-battery");
    await confirmTwoStep(u, codeForStep(secret, stepAt(Date.now()) - 1));
    const waiting = await Promise.all(Array.from({ length: 6 }, async (_, i) => (await signIn({ email: u.email, password: "correct-horse-battery" }, { ip: `${i}` })).pending!));
    const code = codeForStep(secret, stepAt(Date.now()));
    expect(won(await Promise.allSettled(waiting.map((p) => completeSignIn(p, code))))).toBe(1);
  });

  it.runIf(process.env.TEST_PG_URL)("lets servers that start together prepare the database once", async () => {
    const name = `tamdan_test_${process.pid}_empty`;
    await admin((c) => c.query(`create database ${name}`));
    const servers = await Promise.all([1, 2, 3].map(() => createPostgres(urlOf(name))));
    const done = await Promise.all(servers.map((db) => migrate(db)));
    const all = fs.readdirSync("db/migrations").filter((f) => f.endsWith(".sql"));
    expect((await servers[0].query<{ name: string }>("select name from schema_migrations order by name")).rows.map((r) => r.name)).toEqual(all.sort());
    expect(Math.max(...done.map((d) => d.length))).toBeGreaterThan(0);
    await Promise.all(servers.map((db) => db.close()));
  });
});
