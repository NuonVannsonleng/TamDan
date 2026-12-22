// Library (phase 4): lending with every refusal, retries, the hold queue and its expiry, renewals,
// lost and found, reminders, privacy, campus scope, tenant isolation and the module switch.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import { addDays } from "@/lib/dates";
import { seedLibrary } from "@/server/dev/seed-library";
import type { UserRow } from "@/server/services/accounts";
import { listInbox } from "@/server/services/announcements";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { createEmployee, offboardEmployee } from "@/server/services/employees";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import * as lib from "@/server/services/library";
import { createStudent, setStudentStatus } from "@/server/services/students";
import en from "../messages/en/library.json";
import km from "../messages/km/library.json";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const TODAY = "2026-12-21";
let ownerUser: UserRow;
let o: WorkspaceCtx; // owner of alpha
let b: WorkspaceCtx; // owner of beta
let main: string;
let north: string;
let seq = 0;

const on = (ctx: WorkspaceCtx, days: number): WorkspaceCtx => ({ ...ctx, today: addDays(ctx.today, days) });
const key = async (p: Promise<unknown>, code: string) => ((await expectCode(p, code)) as { messageKey: string }).messageKey;
const learner = async (campusId = main, ctx = o) => (await createStudent(ctx, { studentNumber: `S-${++seq}`, displayName: `Learner ${seq}`, campusId })).personId;
const employee = async (campusId = main) =>
  (await createEmployee(o, { employeeNumber: `E-${++seq}`, displayName: `Employee ${seq}`, jobTitle: "Clerk", isEducator: false, campusIds: [campusId], email: "", startDate: "2026-01-01" })).personId;
async function member(role: string, personId: string | null, campusId?: string) {
  const u = await makeUser(`Member ${++seq}`);
  const inv = await createInvitation(o, { email: u.email, role, personId, campusId });
  await acceptInvitation(u, tokenOf(inv.link));
  return ctxFor(u, "alpha-lib", TODAY);
}
const student = async (campusId = main) => member("student", await learner(campusId));
/** A new title with `n` copies; returns its id and codes. */
async function book(n = 1, campusId = main, ctx = o, fields: Record<string, unknown> = {}) {
  const { id } = await lib.createTitle(ctx, { title: `Book ${++seq}`, requestKey: randomUUID(), ...fields });
  const codes = Array.from({ length: n }, (_, i) => `C-${seq}-${i + 1}`);
  if (n) await lib.addCopies(ctx, id, { campusId, codes: codes.join("\n") });
  return { id, codes };
}
const lend = (personId: string, code: string, ctx = o, requestKey: string = randomUUID()) => lib.lendCopy(ctx, { personId, code, requestKey });
const giveBack = async (code: string, ctx = o) => lib.returnLoan(ctx, (await lib.findReturn(ctx, code)).loanId);
const copyOf = async (titleId: string, code: string, ctx = o) => (await lib.getTitle(ctx, titleId)).copies.find((c) => c.code === code)!;

beforeAll(async () => {
  await freshDb();
  ownerUser = await makeUser("Owner A");
  const ownerB = await makeUser("Owner B");
  await makeInstitution(ownerUser, "alpha-lib");
  await makeInstitution(ownerB, "beta-lib");
  await systemQuery(`update institutions set modules = modules || '{"library": true}'::jsonb`);
  o = await ctxFor(ownerUser, "alpha-lib", TODAY);
  b = await ctxFor(ownerB, "beta-lib", TODAY);
  main = (await listCampuses(o))[0].id;
  north = (await addCampus(o, "North")).id;
});

describe("catalogue", () => {
  it("adds a title once however often the form is sent, and rejects the key for other input", async () => {
    const requestKey = randomUUID();
    const first = await lib.createTitle(o, { title: "Once", requestKey });
    expect(await lib.createTitle(o, { title: "Once", requestKey })).toEqual({ id: first.id, replayed: true });
    expect(await key(lib.createTitle(o, { title: "Twice", requestKey }), "conflict")).toBe("library.error.requestReused");
    await expectCode(lib.createTitle(o, { title: " ", requestKey: randomUUID() }), "validation");
    await expectCode(lib.createTitle(b, { title: "Once", requestKey }), "conflict");
  });
  it("copy codes are unique in the institution, whatever their case", async () => {
    const t = await book(2);
    expect(await lib.addCopies(o, t.id, { campusId: main, codes: t.codes.join("\n") })).toEqual({ added: 0 });
    const other = await book(0);
    await expectCode(lib.addCopies(o, other.id, { campusId: main, codes: t.codes[0].toLowerCase() }), "validation");
    // Another institution may use the same code.
    const mainB = (await listCampuses(b))[0].id;
    const tb = await lib.createTitle(b, { title: "B book", requestKey: randomUUID() });
    expect(await lib.addCopies(b, tb.id, { campusId: mainB, codes: t.codes[0] })).toEqual({ added: 1 });
  });
  it("finds titles by title, author, ISBN and copy code, and filters by category, campus and availability", async () => {
    const t = await book(1, north, o, { title: "Quiet Volcano", author: "Zed Writer", isbn: "978-0-00-123456-7", category: "Geology" });
    const ids = async (f: lib.TitleFilters) => (await lib.listTitles(o, f)).rows.map((r) => r.id);
    for (const q of ["quiet vol", "zed", "9780001234567", "0001234", t.codes[0]]) expect(await ids({ q }), q).toEqual([t.id]);
    expect(await ids({ q: "%" })).toEqual([]);
    expect(await ids({ category: "geology" })).toEqual([t.id]);
    expect(await ids({ q: "quiet", campusId: main })).toEqual([]);
    expect(await ids({ q: "quiet", campusId: north, availability: "available" })).toEqual([t.id]);
    await lend(await learner(), t.codes[0]);
    expect(await ids({ q: "quiet", availability: "available" })).toEqual([]);
    expect(await ids({ q: "quiet", availability: "on_loan" })).toEqual([t.id]);
    expect(await ids({ q: "quiet", availability: "unavailable" })).toEqual([t.id]);
    expect((await lib.listTitles(o)).pageSize).toBe(50);
  });
  it("archives a title only when nothing is out or waited for", async () => {
    const t = await book();
    const s = await student();
    await lend(await learner(), t.codes[0]);
    expect(await key(lib.setTitleArchived(o, t.id, true), "conflict")).toBe("library.error.archiveOnLoan");
    const hold = await lib.placeHold(s, t.id);
    await giveBack(t.codes[0]);
    expect(await key(lib.setTitleArchived(o, t.id, true), "conflict")).toBe("library.error.archiveHolds");
    await lib.cancelHold(o, hold.id);
    await lib.setTitleArchived(o, t.id, true);
    expect(await key(lend(await learner(), t.codes[0]), "conflict")).toBe("library.error.titleArchived");
    expect((await lib.searchCatalogue(s, { q: "Book" })).rows.some((r) => r.id === t.id)).toBe(false);
    await lib.setTitleArchived(o, t.id, false);
    await lend(await learner(), t.codes[0]);
  });
});

describe("lending desk", () => {
  it("shows the due date first, lends, returns, and derives the state", async () => {
    const t = await book();
    const p = await learner();
    const check = await lib.checkLend(o, { personId: p, code: t.codes[0].toLowerCase() });
    expect(check).toMatchObject({ refusal: null, dueOn: addDays(TODAY, 14), code: t.codes[0] });
    const r = await lib.lendCopy(o, { personId: p, code: t.codes[0], requestKey: randomUUID(), dueOn: check.dueOn! });
    expect(r.dueOn).toBe(check.dueOn);
    expect((await copyOf(t.id, t.codes[0])).state).toBe("on_loan");
    expect(await giveBack(t.codes[0], on(o, 16))).toMatchObject({ daysLate: 2, setAsideFor: null, replayed: false });
    expect((await copyOf(t.id, t.codes[0])).state).toBe("available");
    expect(await key(lib.findReturn(o, t.codes[0]), "conflict")).toBe("library.error.notOnLoan");
    expect((await systemQuery("select kind from library_loan_events where loan_id=$1 order by created_at", [r.id])).map((e) => e.kind)).toEqual(["loaned", "returned"]);
  });
  it("employees get the longer period", async () => {
    const t = await book();
    expect((await lend(await employee(), t.codes[0])).dueOn).toBe(addDays(TODAY, 28));
  });
  it("a repeated request lends once; the same key for something else is a conflict", async () => {
    const t = await book(2);
    const p = await learner();
    const k = randomUUID();
    const [x, y] = await Promise.all([lend(p, t.codes[0], o, k), lend(p, t.codes[0], o, k)]);
    expect(x.id).toBe(y.id);
    expect([x.replayed, y.replayed].sort()).toEqual([false, true]);
    expect(await key(lend(p, t.codes[1], o, k), "conflict")).toBe("library.error.requestReused");
    // A retried return closes only the loan it was for, even after the copy went out again.
    expect((await lib.returnLoan(o, x.id)).replayed).toBe(false);
    const next = await lend(await learner(), t.codes[0]);
    expect((await lib.returnLoan(o, x.id)).replayed).toBe(true);
    expect((await systemQuery("select closed_on from library_loans where id=$1", [next.id]))[0].closed_on).toBeNull();
  });
  it("two desks can't lend the same copy", async () => {
    const t = await book();
    const res = await Promise.allSettled([lend(await learner(), t.codes[0]), lend(await learner(), t.codes[0])]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((res.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "conflict", messageKey: "library.error.onLoan" });
  });
  it("refuses with a plain reason", async () => {
    const t = await book(2);
    const p = await learner();
    await lend(p, t.codes[0]);
    const why = async (personId: string, code: string) => {
      const c = await lib.checkLend(o, { personId, code });
      expect(await key(lend(personId, code), "conflict")).toBe(c.refusal);
      return c.refusal;
    };
    expect(await why(await learner(), t.codes[0])).toBe("library.error.onLoan");
    expect(await why(p, t.codes[0])).toBe("library.error.alreadyTheirs");
    const free = await copyOf(t.id, t.codes[1]);
    await lib.setCopyStatus(o, free.id, "lost");
    expect(await why(p, t.codes[1])).toBe("library.error.copyLost");
    await lib.setCopyStatus(o, free.id, "withdrawn");
    expect(await why(p, t.codes[1])).toBe("library.error.copyWithdrawn");
    await lib.setCopyStatus(o, free.id, "active");
    const gone = await learner();
    await setStudentStatus(o, gone, { status: "withdrawn", reason: "Moved", effectiveDate: TODAY });
    expect(await why(gone, t.codes[1])).toBe("library.error.borrowerLeft");
    await lend(p, (await book()).codes[0]);
    await lend(p, (await book()).codes[0]);
    expect(await why(p, t.codes[1])).toBe("library.error.limit");
    expect(await key(lend(p, "no-such-code"), "not_found")).toBe("library.error.codeUnknown");
    await expectCode(lend(randomUUID(), t.codes[1]), "not_found");
    expect(await key(lib.lendCopy(o, { personId: await learner(), code: t.codes[1], requestKey: randomUUID(), dueOn: "2027-06-01" }), "conflict")).toBe("library.error.dueChanged");
  });
  it("losing a copy closes the loan as lost; finding it puts it back and keeps the history", async () => {
    const t = await book();
    const p = await learner();
    const { id } = await lend(p, t.codes[0]);
    const c = await copyOf(t.id, t.codes[0]);
    expect(await key(lib.setCopyStatus(o, c.id, "lost"), "conflict")).toBe("library.error.statusOnLoan");
    expect(await key(lib.setCopyStatus(o, c.id, "withdrawn"), "conflict")).toBe("library.error.statusOnLoan");
    await lib.loseLoan(o, id);
    await lib.loseLoan(o, id);
    expect((await copyOf(t.id, t.codes[0])).state).toBe("lost");
    expect(await key(lib.findReturn(o, t.codes[0]), "conflict")).toBe("library.error.returnLost");
    await lib.setCopyStatus(o, c.id, "active");
    const v = await lib.getBorrower(o, p);
    expect(v.open).toEqual([]);
    expect(v.history[0]).toMatchObject({ outcome: "lost", found: true });
    await lend(p, t.codes[0]);
  });
  it("counts and offboarding warning give numbers only", async () => {
    const e = await employee();
    await lend(e, (await book()).codes[0]);
    expect(await lib.openLoansForLeaver(o, e)).toBe(1);
    const hr = await member("hr_officer", null);
    expect(await lib.openLoansForLeaver(hr, e)).toBe(1);
    await expectCode(lib.openLoansForLeaver(await member("librarian", null), e), "forbidden");
    await expectCode(lib.openLoansForLeaver(b, e), "not_found");
    // Someone who left still shows up with what they have, and can bring it back.
    await offboardEmployee(o, e, { effectiveDate: TODAY, reason: "" });
    const later = on(o, 60);
    const v = await lib.getBorrower(later, e);
    expect(v.person.left).toBe(true);
    expect((await lib.listLoans(later, { q: v.person.number })).rows[0]).toMatchObject({ left: true, person_id: e });
    expect(await key(lib.renewLoan(later, { loanId: v.open[0].id, renewals: 0 }), "conflict")).toBe("library.error.borrowerLeft");
    expect(await key(lib.remindOverdue(later, e), "conflict")).toBe("library.error.remindLeft");
    await giveBack(v.open[0].code, later);
  });
});

describe("renewals", () => {
  it("renews once per press, then stops at the limit; not while someone waits", async () => {
    const t = await book();
    const s = await student();
    const { id } = await lend(s.personId, t.codes[0]);
    expect(await key(lib.renewLoan(s, { loanId: id, renewals: 0 }), "conflict")).toBe("library.error.renewNoGain");
    const later = on(s, 5);
    const waiting = await student();
    const hold = await lib.placeHold(waiting, t.id);
    expect((await lib.myLibrary(later)).loans[0].renew_block).toBe("library.error.renewWaiting");
    expect(await key(lib.renewLoan(later, { loanId: id, renewals: 0 }), "conflict")).toBe("library.error.renewWaiting");
    await lib.cancelHold(waiting, hold.id);
    const due = addDays(TODAY, 19);
    expect(await lib.renewLoan(later, { loanId: id, renewals: 0 })).toEqual({ dueOn: due, replayed: false });
    expect(await lib.renewLoan(later, { loanId: id, renewals: 0 })).toEqual({ dueOn: due, replayed: true });
    expect(await key(lib.renewLoan(on(s, 8), { loanId: id, renewals: 1 }), "conflict")).toBe("library.error.renewalsUsed");
    await expectCode(lib.renewLoan(await student(), { loanId: id, renewals: 0 }), "not_found");
    await expectCode(lib.renewLoan(b, { loanId: id, renewals: 0 }), "not_found");
  });
});

describe("holds", () => {
  it("first come, first served; the copy is set aside, the person is told, and expiry moves it on", async () => {
    const t = await book();
    const [s1, s2, s3] = [await student(), await student(), await student()];
    expect(await key(lib.placeHold(s1, t.id), "conflict")).toBe("library.error.holdAvailable");
    const borrower = await learner();
    await lend(borrower, t.codes[0]);
    const h1 = await lib.placeHold(s1, t.id);
    expect(await lib.placeHold(s1, t.id)).toEqual({ id: h1.id, replayed: true });
    await lib.placeHold(s2, t.id);
    await lib.placeHold(s3, t.id);
    expect((await lib.myLibrary(s3)).holds[0]).toMatchObject({ status: "waiting", ahead: 2 });
    const r = await giveBack(t.codes[0]);
    const until = addDays(TODAY, 3);
    expect(r.setAsideFor).toMatchObject({ until });
    expect((await lib.myLibrary(s1)).holds[0]).toMatchObject({ status: "ready", ready_until: until });
    const [notice] = await listInbox(s1, "en");
    expect(notice.title).toBe(en.library.notify.ready.title);
    expect(`${notice.title} ${notice.body}`).not.toContain("Book ");
    expect(await listInbox(s2, "en")).toEqual([]);
    expect((await copyOf(t.id, t.codes[0])).state).toBe("set_aside");
    expect(await key(lend(s2.personId, t.codes[0]), "conflict")).toBe("library.error.setAside");
    // Still theirs on the last day; the day after, reading it passes it to the next person.
    expect((await lib.myLibrary(on(s1, 3))).holds).toHaveLength(1);
    expect((await lib.myLibrary(on(s2, 4))).holds[0]).toMatchObject({ status: "ready", ready_until: addDays(TODAY, 7) });
    expect((await lib.myLibrary(on(s1, 4))).holds).toEqual([]);
    expect(await listInbox(s2, "en")).toHaveLength(1);
    // Cancelling passes it on too, and the third person collects it.
    await lib.cancelHold(on(s2, 4), (await lib.myLibrary(on(s2, 4))).holds[0].id);
    await lend(s3.personId, t.codes[0], on(o, 4));
    expect((await systemQuery("select status from library_holds where title_id=$1 order by requested_at", [t.id])).map((h) => h.status)).toEqual(["expired", "cancelled", "fulfilled"]);
  });
  it("lending applies an expired collection time by itself", async () => {
    const t = await book();
    const s = await student();
    await lend(await learner(), t.codes[0]);
    await lib.placeHold(s, t.id);
    await giveBack(t.codes[0]);
    const other = await learner();
    expect((await lib.checkLend(on(o, 3), { personId: other, code: t.codes[0] })).refusal).toBe("library.error.setAside");
    await lend(other, t.codes[0], on(o, 4));
  });
  it("a set-aside copy that is lost gives the person their place back; a new copy serves them", async () => {
    const t = await book();
    const s = await student();
    await lend(await learner(), t.codes[0]);
    await lib.placeHold(s, t.id);
    await giveBack(t.codes[0]);
    await lib.setCopyStatus(o, (await copyOf(t.id, t.codes[0])).id, "lost");
    expect((await lib.myLibrary(s)).holds[0].status).toBe("waiting");
    const extra = `X-${++seq}`;
    await lib.addCopies(o, t.id, { campusId: main, codes: extra });
    expect((await copyOf(t.id, extra)).state).toBe("set_aside");
  });
  it("skips people who have left, and refuses holds that make no sense", async () => {
    const t = await book();
    const [s1, s2] = [await student(), await student()];
    await lend(s2.personId, t.codes[0]);
    expect(await key(lib.placeHold(s2, t.id), "conflict")).toBe("library.error.holdHaveIt");
    expect(await key(lib.placeHold(s1, (await book(0)).id), "conflict")).toBe("library.error.holdNoCopies");
    await lib.placeHold(s1, t.id);
    await setStudentStatus(o, s1.personId, { status: "withdrawn", reason: "Moved", effectiveDate: TODAY });
    expect((await giveBack(t.codes[0])).setAsideFor).toBeNull();
    expect((await copyOf(t.id, t.codes[0])).state).toBe("available");
  });
});

describe("reminders", () => {
  it("one notice per person and day, without naming the title", async () => {
    const s = await student();
    const t = await book(1, main, o, { title: "Private Subject" });
    await lend(s.personId, t.codes[0]);
    expect(await key(lib.remindOverdue(o, s.personId), "not_found")).toBe("library.error.nothingOverdue");
    const late = on(o, 20);
    expect((await lib.listLoans(late, { q: t.codes[0] })).rows[0]).toMatchObject({ days_late: 6, has_account: true, reminded: false });
    expect(await lib.remindOverdue(late, s.personId)).toEqual({ sent: true });
    expect(await lib.remindOverdue(late, s.personId)).toEqual({ sent: false });
    expect((await lib.listLoans(late, { q: t.codes[0] })).rows[0].reminded).toBe(true);
    const inbox = await listInbox(s, "en");
    expect(inbox).toHaveLength(1);
    expect(JSON.stringify(inbox)).not.toContain("Private Subject");
    expect(await lib.remindOverdue(on(o, 21), s.personId)).toEqual({ sent: true });
    const noAccount = await learner();
    await lend(noAccount, (await book()).codes[0]);
    expect(await key(lib.remindOverdue(late, noAccount), "conflict")).toBe("library.error.noAccount");
  });
});

describe("rules", () => {
  it("are suggested until saved, apply at once, and need the whole institution", async () => {
    expect(await lib.getLibrarySettings(b)).toMatchObject({ suggested: true, learner_loan_days: 14 });
    const input = { ...lib.SUGGESTED_SETTINGS, learner_loan_days: "7", learner_max_loans: "0" };
    await lib.saveLibrarySettings(b, input);
    expect(await lib.getLibrarySettings(b)).toMatchObject({ suggested: false, learner_loan_days: 7, learner_max_loans: 0 });
    await expectCode(lib.saveLibrarySettings(b, { ...input, learner_max_loans: "" }), "validation");
    await expectCode(lib.saveLibrarySettings(b, { ...input, hold_days: "0" }), "validation");
    const campusB = (await listCampuses(b))[0].id;
    const { codes } = await (async () => {
      const t = await lib.createTitle(b, { title: "Rule book", requestKey: randomUUID() });
      await lib.addCopies(b, t.id, { campusId: campusB, codes: "RULE-1" });
      return { codes: ["RULE-1"] };
    })();
    expect(await key(lend(await learner(campusB, b), codes[0], b), "conflict")).toBe("library.error.limit");
    const limited = await member("librarian", null, north);
    expect((await lib.getLibrarySettings(limited)).canEdit).toBe(false);
    expect(await key(lib.saveLibrarySettings(limited, input), "forbidden")).toBe("library.error.wholeOnly");
  });
});

describe("who sees what", () => {
  it("a librarian limited to a campus works only with that campus", async () => {
    const l = await member("librarian", null, north);
    const here = await book(1, north);
    const there = await book(1, main);
    const both = await book(1, north);
    await lib.addCopies(o, both.id, { campusId: main, codes: `M-${++seq}` });
    expect(await key(lib.checkLend(l, { personId: await learner(north), code: there.codes[0] }), "not_found")).toBe("library.error.codeUnknown");
    await expectCode(lend(await learner(main), here.codes[0], l), "not_found");
    await lend(await learner(north), here.codes[0], l);
    const p = await learner(main);
    const { id } = await lend(p, there.codes[0]);
    await expectCode(lib.returnLoan(l, id), "not_found");
    await expectCode(lib.renewLoan(l, { loanId: id, renewals: 0 }), "not_found");
    await expectCode(lib.getBorrower(l, p), "not_found");
    const seen = await lib.getTitle(l, both.id);
    expect([seen.copies.length, seen.elsewhere, seen.canEditTitle]).toEqual([1, 1, false]);
    expect(await key(lib.updateTitle(l, both.id, { title: "Mine" }), "forbidden")).toBe("library.error.sharedTitle");
    await expectCode(lib.addCopies(l, here.id, { campusId: main, codes: "NOPE-1" }), "validation");
    expect((await lib.listLoans(l, { state: "open" })).rows.every((g) => g.loans.every((x) => x.campus_name === "North"))).toBe(true);
    // A copy set aside here can be collected by someone from another campus; their name shows only then.
    const s = await student(main);
    await lib.placeHold(s, here.id);
    expect((await lib.getTitle(l, here.id)).queue[0].person).toBeNull();
    await giveBack(here.codes[0], l);
    expect((await lib.getTitle(l, here.id)).queue[0].person?.id).toBe(s.personId);
    await lend(s.personId, here.codes[0], l);
  });

  it("readers see counts and their own loans, never who has a copy", async () => {
    const t = await book(1, main, o, { title: "Secret Reader Test" });
    const s1 = await student();
    const s2 = await student();
    await lend(s1.personId, t.codes[0]);
    const r = await lib.searchCatalogue(s2, { q: "Secret Reader" });
    expect(r.rows[0]).toMatchObject({ copies: 1, available: 0, mine: null });
    expect(Object.keys(r.rows[0]).sort()).toEqual(["author", "available", "category", "copies", "description", "id", "isbn", "language", "mine", "published_year", "title"]);
    expect(JSON.stringify([r, await lib.myLibrary(s2)])).not.toContain(s1.personId);
    expect((await lib.searchCatalogue(s1, { q: "Secret Reader" })).rows[0].mine).toBe("loan");
    expect((await lib.myLibrary(s1)).loans).toHaveLength(1);
    const h = await lib.placeHold(s2, t.id);
    await expectCode(lib.cancelHold(s1, h.id), "not_found");
    await giveBack(t.codes[0]);
    expect((await lib.myLibrary(s1)).history).toHaveLength(1);
    expect((await lib.myLibrary(s2)).history).toEqual([]);
  });

  it("only library staff run the desk; an employee borrows; a guardian does neither", async () => {
    const t = await book();
    const staffCalls = (c: WorkspaceCtx): Promise<unknown>[] => [
      lib.listTitles(c),
      lib.getTitle(c, t.id),
      lib.createTitle(c, { title: "x", requestKey: randomUUID() }),
      lib.lendCopy(c, {}),
      lib.checkLend(c, {}),
      lib.findReturn(c, "x"),
      lib.returnLoan(c, t.id),
      lib.loseLoan(c, t.id),
      lib.listLoans(c),
      lib.listHolds(c),
      lib.getBorrower(c, c.personId),
      lib.remindOverdue(c, c.personId),
      lib.findBorrowers(c, "learner"),
      lib.getLibrarySettings(c),
      lib.saveLibrarySettings(c, {}),
      lib.deskSummary(c),
    ];
    const teacher = await member("teacher", await employee());
    const officer = await member("services_officer", await employee());
    for (const c of [teacher, officer, await student()]) {
      for (const p of staffCalls(c)) await expectCode(p, "forbidden");
      expect((await lib.myLibrary(c)).loans).toEqual([]);
    }
    const librarian = await member("librarian", null);
    expect((await lib.listTitles(librarian)).total).toBeGreaterThan(0);
    await expectCode(lib.myLibrary(librarian), "forbidden"); // no learner or employee record
    await expectCode(lib.placeHold(librarian, t.id), "forbidden");
    expect(Object.keys((await lib.findBorrowers(librarian, "learner"))[0]).sort()).toEqual(["detail", "display_name", "local_name", "number", "person_id"]);
  });

  it("another institution's records are not found", async () => {
    const t = await book();
    const p = await learner();
    const { id } = await lend(p, t.codes[0]);
    const c = await copyOf(t.id, t.codes[0]);
    const s = await student();
    const h = await lib.placeHold(s, t.id);
    for (const call of [
      lib.getTitle(b, t.id),
      lib.updateTitle(b, t.id, { title: "x" }),
      lib.setTitleArchived(b, t.id, true),
      lib.addCopies(b, t.id, { campusId: main, codes: "Z" }),
      lib.updateCopy(b, c.id, { code: "Z", campusId: main }),
      lib.setCopyStatus(b, c.id, "lost"),
      lib.checkLend(b, { personId: p, code: t.codes[0] }),
      lib.returnLoan(b, id),
      lib.loseLoan(b, id),
      lib.getBorrower(b, p),
      lib.remindOverdue(b, p),
      lib.cancelHold(b, h.id),
    ])
      await expectCode(call, "not_found");
  });

  it("with the module off nobody gets in, not even the owner", async () => {
    const off = (c: WorkspaceCtx): WorkspaceCtx => ({ ...c, institution: { ...c.institution, modules: { ...c.institution.modules, library: false } } });
    const c = off({ ...o, isStudent: true });
    for (const call of [
      lib.listTitles(c),
      lib.getTitle(c, main),
      lib.createTitle(c, {}),
      lib.updateTitle(c, main, {}),
      lib.setTitleArchived(c, main, true),
      lib.addCopies(c, main, {}),
      lib.updateCopy(c, main, {}),
      lib.setCopyStatus(c, main, "lost"),
      lib.getLibrarySettings(c),
      lib.saveLibrarySettings(c, {}),
      lib.findBorrowers(c, "ab"),
      lib.checkLend(c, {}),
      lib.lendCopy(c, {}),
      lib.findReturn(c, "a"),
      lib.returnLoan(c, main),
      lib.loseLoan(c, main),
      lib.renewLoan(c, {}),
      lib.deskSummary(c),
      lib.getBorrower(c, main),
      lib.listLoans(c),
      lib.listHolds(c),
      lib.remindOverdue(c, main),
      lib.myLibrary(c),
      lib.searchCatalogue(c),
      lib.placeHold(c, main),
      lib.cancelHold(c, main),
      lib.openLoansForLeaver(c, main),
    ])
      expect(await key(call, "forbidden")).toBe("error.moduleDisabled");
  });
});

describe("demo seed and messages", () => {
  it("seeds once", async () => {
    const u = await makeUser("Owner S");
    await makeInstitution(u, "seed-lib");
    await systemQuery(`update institutions set modules = modules || '{"library": true}' where slug='seed-lib'`);
    const ctx = await ctxFor(u, "seed-lib", TODAY);
    const campusId = (await listCampuses(ctx))[0].id;
    const learnerPersonIds: string[] = [];
    for (let i = 0; i < 5; i++) learnerPersonIds.push(await learner(campusId, ctx));
    const driverPersonId = (await createEmployee(ctx, { employeeNumber: "D-1", displayName: "Driver Demo", jobTitle: "Driver", isEducator: false, campusIds: [campusId], email: "", startDate: "2026-01-01" })).personId;
    for (let i = 0; i < 2; i++) await seedLibrary({ today: TODAY, campusId, librarian: ctx, learnerPersonIds, driverPersonId });
    expect(await lib.deskSummary(ctx)).toEqual({ on_loan: 5, overdue: 2, ready: 1, titles: 10 });
    expect((await lib.listHolds(ctx, { state: "waiting" })).total).toBe(1);
    expect((await lib.getLibrarySettings(ctx)).suggested).toBe(true);
  });
  it("has a Khmer draft with the same placeholders for every message, and every key in use exists", async () => {
    const flat = (x: object, p = ""): [string, string][] => Object.entries(x).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v] as [string, string]] : flat(v as object, `${p}${k}.`)));
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    const kmMap = new Map(flat(km.library));
    const enList = flat(en.library);
    expect([...kmMap.keys()].sort()).toEqual(enList.map(([k]) => k).sort());
    for (const [k, v] of enList) expect(holes(kmMap.get(k)!), k).toBe(holes(v));
    const { readFileSync, globSync } = await import("node:fs");
    const keys = new Set(enList.map(([k]) => `library.${k}`));
    for (const f of [...globSync("src/app/w/*/library/**/*.tsx"), "src/server/services/library.ts"])
      for (const m of readFileSync(f, "utf8").matchAll(/"(library\.[a-zA-Z_]+(?:\.[a-zA-Z_]+)+)"/g)) if (m[1] !== "library.manage" && !/^library\.notify\.\w+$/.test(m[1])) expect(keys.has(m[1]), `${f}: ${m[1]}`).toBe(true);
  });
  it("workspace code can't rewrite loan history", async () => {
    await expect(ctxTx(o, (tx) => tx.query("update library_loan_events set kind='returned'"))).rejects.toThrow(/permission denied/);
  });
});
