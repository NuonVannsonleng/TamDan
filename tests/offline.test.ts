// Milestone P5-4: offline attendance. The server side, the device copy (with an in-memory store
// instead of IndexedDB) and what the service worker may keep.
// Dates: 2026-12-21 is a Monday. The institution is in Asia/Phnom_Penh (UTC+7).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf, tryCtx } from "./helpers";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { listCampuses } from "@/server/services/campuses";
import { addMeetingRule, assignTeacher, cancelSession, createSection, endTeachingAssignment } from "@/server/services/academics";
import { createEmployee } from "@/server/services/employees";
import { endMembership } from "@/server/services/members";
import { createStudent, enroll } from "@/server/services/students";
import { getRegister, saveDraft, submitRegister } from "@/server/services/attendance";
import * as leave from "@/server/services/leave";
import * as cover from "@/server/services/cover";
import { prepareOffline, sendOffline, startOfDate } from "@/server/services/offline";
import { createVault, localLock, MAX_UNSENT_DAYS, VaultError, type OfflineStore, type Vault } from "@/lib/offline/vault";
import { sendWaiting, type SendOptions, type Transport } from "@/lib/offline/send";
import { newKey, seal, unseal } from "@/lib/offline/crypto";
import { returnPath } from "@/lib/offline/return-path";
import { OFFLINE_MESSAGES } from "@/lib/offline/messages";
import type { OfflineMark, OfflinePack, SendInput, SendResult } from "@/lib/offline/types";

const MON = "2026-12-21";
const TUE = "2026-12-22";
const WED = "2026-12-23";
const root = path.resolve(import.meta.dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

// ───────────── Server ─────────────

interface World {
  slug: string;
  users: Record<string, UserRow>;
  people: Record<string, string>;
  assignment: string;
  sections: Record<string, string>;
  learners: string[];
}

/** ann teaches 7A, cat teaches 7B, ben teaches nothing. Three learners in 7A, two with one name. */
async function world(slug: string): Promise<World> {
  const owner = await makeUser(`Owner ${slug}`);
  await makeInstitution(owner, slug);
  await systemQuery(`update institutions set modules = modules || '{"leave": true, "offlineAttendance": true}' where slug=$1`, [slug]);
  const o = await ctxFor(owner, slug, "2026-12-01");
  const [campus] = await listCampuses(o);
  const users: Record<string, UserRow> = { owner };
  const people: Record<string, string> = {};
  for (const k of ["ann", "ben", "cat"]) {
    const email = `${k}@${slug}.example.test`;
    people[k] = (await createEmployee(o, { employeeNumber: `E-${k}`, displayName: `${k} ${slug}`, jobTitle: "Teacher", isEducator: true, campusIds: [campus.id], email, startDate: "2026-09-01" })).personId;
    users[k] = await makeUser(k, email);
    await acceptInvitation(users[k], tokenOf((await createInvitation(o, { email, role: "teacher", personId: people[k] })).link));
  }
  const sections: Record<string, string> = {};
  for (const [name, who] of [["7A", "ann"], ["7B", "cat"]]) {
    const s = await createSection(o, { name: `Grade ${name}`, kind: "homeroom", campusId: campus.id });
    for (const weekday of [1, 2, 3, 4, 5]) await addMeetingRule(o, { sectionId: s.id, weekday, startTime: "07:30", endTime: "08:00" });
    await assignTeacher(o, { sectionId: s.id, personId: people[who], startDate: "2026-09-01" });
    sections[name] = s.id;
  }
  const learners: string[] = [];
  for (const [i, name] of ["Sok Dara", "Sok Dara", "Chan Lina"].entries()) {
    const s = await createStudent(o, { studentNumber: `S-${i + 1}`, displayName: name, localName: i === 2 ? "ចាន់ លីណា" : undefined, campusId: campus.id });
    await enroll(o, { personId: s.personId, sectionId: sections["7A"], startDate: "2026-09-01" });
    learners.push(s.personId);
  }
  const [a] = await systemQuery<{ id: string }>("select id from teaching_assignments where section_id=$1", [sections["7A"]]);
  return { slug, users, people, assignment: a.id, sections, learners };
}

describe("server: preparing and sending", () => {
  let w: World;
  let other: World;
  const at = (who: string, day = MON, x = w) => ctxFor(x.users[who], x.slug, day);
  const all = (status: OfflineMark, ids = w.learners) => ids.map((personId) => ({ personId, status }));
  /** What a device would send for the only session of a pack. */
  const inputOf = (p: OfflinePack, over: Partial<SendInput> = {}): SendInput => ({
    userId: p.userId,
    institutionId: p.institutionId,
    sessionId: p.sessions[0].sessionId,
    baseVersion: p.sessions[0].baseVersion,
    submitKey: p.sessions[0].submitKey,
    finished: true,
    marks: all("present"),
    ...over,
  });
  const setModule = (on: boolean) => systemQuery(`update institutions set modules = modules || '{"offlineAttendance": ${on}}' where slug=$1`, [w.slug]);

  beforeAll(async () => {
    await freshDb();
    w = await world("off");
    other = await world("off-two");
  });

  it("hands out only the teacher's own open sessions of today, with the agreed fields and nothing else", async () => {
    const ann = await at("ann");
    const p = await prepareOffline(ann, 1_000);
    expect(p.sessions.map((s) => [s.label, s.date])).toEqual([["Grade 7A", MON]]);
    expect(p).toMatchObject({ userId: ann.user.id, institutionId: ann.institution.id, slug: "off", date: MON, serverNow: 1_000, submittedCount: 0 });
    expect(Object.keys(p.sessions[0]).sort()).toEqual(["baseVersion", "date", "endTime", "label", "learners", "marks", "sessionId", "startTime", "submitKey"]);
    for (const l of p.sessions[0].learners) expect(Object.keys(l).sort()).toEqual(["displayName", "localName", "personId", "studentNumber"]);
    // The student number tells the two apart.
    expect(p.sessions[0].learners.filter((l) => l.displayName === "Sok Dara").map((l) => l.studentNumber).sort()).toEqual(["S-1", "S-2"]);
    // Midnight in Phnom Penh is 17:00 UTC.
    expect(new Date(p.expiresAt).toISOString()).toBe("2026-12-21T17:00:00.000Z");
    expect((await prepareOffline(await at("ben"))).sessions).toEqual([]);
    expect((await prepareOffline(await at("cat"))).sessions.map((s) => s.label)).toEqual(["Grade 7B"]);
  });

  it("finds the start of a day across clock changes", () => {
    expect(new Date(startOfDate("2026-03-29", "Europe/Paris")).toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(new Date(startOfDate("2026-03-30", "Europe/Paris")).toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect(new Date(startOfDate("2026-10-26", "Europe/Paris")).toISOString()).toBe("2026-10-25T23:00:00.000Z");
  });

  it("audits preparing with counts only", async () => {
    const rows = await systemQuery<{ details: unknown }>("select details from audit_events where action='attendance.offlinePrepared' and actor_user_id=$1 order by created_at limit 1", [w.users.ann.id]);
    expect(rows[0].details).toEqual({ sessions: 1, learners: 3 });
  });

  it("needs the module and the permission", async () => {
    const ann = await at("ann");
    await expectCode(prepareOffline({ ...ann, perms: new Set([...ann.perms].filter((x) => x !== "attendance.take")) }), "forbidden");
    // An owner may take registers in principle, but teaches nothing here.
    expect((await prepareOffline(await at("owner"))).sessions).toEqual([]);
    const p = await prepareOffline(await at("ann"));
    await setModule(false);
    try {
      const e = (await expectCode(prepareOffline(await at("ann")), "forbidden")) as { messageKey: string };
      expect(e.messageKey).toBe("error.moduleDisabled");
      expect(await sendOffline(await at("ann"), inputOf(p))).toEqual({ result: "refused", reason: "module" });
      expect((await getRegister(await at("ann"), p.sessions[0].sessionId)).register).toBeNull();
    } finally {
      await setModule(true);
    }
  });

  it("refuses another person's device, another teacher's class and another institution", async () => {
    const p = await prepareOffline(await at("ann"));
    const cat = await at("cat");
    expect(await sendOffline(cat, inputOf(p))).toEqual({ result: "refused", reason: "account" });
    expect(await sendOffline(cat, inputOf(p, { userId: cat.user.id }))).toEqual({ result: "refused", reason: "access" });
    const theirs = await prepareOffline(await at("ann", MON, other));
    const ann = await at("ann");
    expect(await sendOffline(ann, inputOf(theirs))).toEqual({ result: "refused", reason: "account" });
    expect(await sendOffline(ann, inputOf(theirs, { userId: p.userId, institutionId: p.institutionId }))).toEqual({ result: "refused", reason: "access" });
    expect((await getRegister(await at("ann", MON, other), theirs.sessions[0].sessionId)).register).toBeNull();
    await expectCode(sendOffline(ann, { ...inputOf(p), marks: [{ personId: w.learners[0], status: "sick" }] }), "validation");
  });

  it("submits once: a retry with the same key is recognised, changed marks under that key are not swallowed", async () => {
    const ann = await at("ann");
    const p = await prepareOffline(ann);
    const input = inputOf(p);
    expect(await sendOffline(ann, input)).toMatchObject({ result: "sent", draft: false, replay: false });
    expect(await sendOffline(ann, input)).toMatchObject({ result: "sent", draft: false, replay: true });
    const [{ n }] = await systemQuery<{ n: number }>("select count(*)::int as n from audit_events where action='attendance.submitted' and target_id=$1", [input.sessionId]);
    expect(n).toBe(1);
    const changed = await sendOffline(ann, { ...input, marks: [...all("present", w.learners.slice(1)), { personId: w.learners[0], status: "absent" }] });
    expect(changed).toMatchObject({ result: "conflict", submitted: true, rows: [{ personId: w.learners[0], mine: "absent", server: "present" }] });
    // Submitted registers are not handed out again.
    expect(await prepareOffline(ann)).toMatchObject({ sessions: [], submittedCount: 1 });
  });

  it("never overwrites a colleague's or an earlier register, and shows both sides", async () => {
    const ann = await at("ann", TUE);
    const p = await prepareOffline(ann);
    const id = p.sessions[0].sessionId;
    await saveDraft(ann, { sessionId: id, baseVersion: 0, marks: [{ personId: w.learners[0], status: "late", note: "Bus was late" }] });
    const c = await sendOffline(ann, inputOf(p));
    expect(c).toMatchObject({ result: "conflict", submitted: false });
    expect(c.result === "conflict" && c.rows.map((r) => [r.mine, r.server])).toEqual(expect.arrayContaining([["present", "late"], ["present", null]]));
    expect((await getRegister(ann, id)).entries.filter((e) => e.status)).toHaveLength(1);

    // Prepared again from the draft: its mark comes along, its note stays on the server and survives.
    const again = await prepareOffline(ann);
    expect(again.sessions[0]).toMatchObject({ baseVersion: 1, marks: [{ personId: w.learners[0], status: "late" }] });
    expect(JSON.stringify(again)).not.toContain("Bus was late");
    // Unfinished: a draft. Lost answer, sent again: recognised, no second version.
    const part = inputOf(again, { finished: false, marks: w.learners.map((personId, i) => ({ personId, status: i < 2 ? ("late" as const) : null })) });
    expect(await sendOffline(ann, part)).toMatchObject({ result: "sent", draft: true, replay: false, version: 2 });
    expect(await sendOffline(ann, part)).toMatchObject({ result: "sent", draft: true, replay: true, version: 2 });
    const v = await getRegister(ann, id);
    expect(v.register?.status).toBe("draft");
    expect(v.entries.find((e) => e.person_id === w.learners[0])).toMatchObject({ status: "late", note: "Bus was late" });
    await submitRegister(ann, { sessionId: id, baseVersion: 2, submitKey: "online-submit-key", marks: all("present") });
    expect(await sendOffline(ann, part)).toMatchObject({ result: "conflict", submitted: true });
  });

  it("accepts yesterday's register the next morning, and a covered one while the cover rule allows it", async () => {
    // hr work is done by the owner here.
    const o = await at("owner");
    const type = (await leave.createLeaveType(o, { name: "Annual", isPaid: "on", allowanceDays: "5" })).id;
    const { id: requestId } = await leave.requestLeave(await at("ann"), { leaveTypeId: type, startDate: WED, endDate: WED, requestKey: "offline-leave-request" });
    await leave.decideLeave(o, { requestId, version: 1, decision: "approve" });
    const away = (await cover.listCoverSessions(o)).rows.find((r) => r.date === WED)!;
    const a = await cover.assignCover(o, { sessionId: away.session_id, absentPersonId: w.people.ann, coverPersonId: w.people.ben, currentCoverId: "" });

    expect((await prepareOffline(await at("ben", TUE))).sessions).toEqual([]);
    const p = await prepareOffline(await at("ben", WED));
    expect(p.sessions.map((s) => s.sessionId)).toEqual([away.session_id]);
    expect(await sendOffline(await at("ben", "2026-12-27"), inputOf(p))).toEqual({ result: "refused", reason: "access" });
    await cover.cancelCover(o, a.id);
    expect(await sendOffline(await at("ben", "2026-12-24"), inputOf(p))).toEqual({ result: "refused", reason: "access" });
    await cover.assignCover(o, { sessionId: away.session_id, absentPersonId: w.people.ann, coverPersonId: w.people.ben, currentCoverId: "" });
    expect(await sendOffline(await at("ben", "2026-12-24"), inputOf(p))).toMatchObject({ result: "sent", draft: false });
  });

  it("reports a changed class list and saves what still fits only when asked to", async () => {
    const day = "2026-12-28";
    const ann = await at("ann", day);
    const p = await prepareOffline(ann);
    const o = await at("owner");
    const s = await createStudent(o, { studentNumber: "S-9", displayName: "New Learner", campusId: (await listCampuses(o))[0].id });
    await enroll(o, { personId: s.personId, sectionId: w.sections["7A"], startDate: day });
    const gone = crypto.randomUUID(); // as if a learner had left
    const input = inputOf(p, { marks: [...all("present"), { personId: gone, status: "present" }] });
    expect(await sendOffline(ann, input)).toEqual({ result: "roster", added: 1, removed: 1 });
    expect((await getRegister(ann, input.sessionId)).register).toBeNull();
    expect(await sendOffline(ann, { ...input, finished: false })).toMatchObject({ result: "sent", draft: true, left: 1 });
    expect((await getRegister(ann, input.sessionId)).entries.filter((e) => e.status)).toHaveLength(3);
  });

  it("says when a session was cancelled or the assignment ended", async () => {
    const day = "2026-12-29";
    const p = await prepareOffline(await at("ann", day));
    await cancelSession(await at("owner", day), p.sessions[0].sessionId, "Synthetic holiday");
    expect(await sendOffline(await at("ann", day), inputOf(p))).toEqual({ result: "refused", reason: "cancelled" });

    const next = "2026-12-30";
    const q = await prepareOffline(await at("ann", next));
    await endTeachingAssignment(await at("owner", next), w.assignment, day);
    expect(await sendOffline(await at("ann", next), inputOf(q))).toEqual({ result: "refused", reason: "access" });
    await endMembership(await at("owner", next), (await at("ann", next)).membershipId);
    expect(await tryCtx(w.users.ann, w.slug, next)).toBeNull(); // the action answers "workspace"
  });

  it("a read-only workspace refuses and says why, but still recognises what arrived before", async () => {
    const early = await prepareOffline(await at("ann", MON, other));
    const marks = other.learners.map((personId) => ({ personId, status: "present" as const }));
    const arrived = inputOf(early, { marks });
    expect(await sendOffline(await at("ann", MON, other), arrived)).toMatchObject({ result: "sent", replay: false });
    const p = await prepareOffline(await at("ann", TUE, other));
    // The trial and its grace days are over.
    await systemQuery("alter table subscription_periods disable trigger keep_issued");
    await systemQuery("update subscription_periods set starts_on = starts_on - 60, ends_on = ends_on - 60 where institution_id=$1", [p.institutionId]);
    await systemQuery("alter table subscription_periods enable trigger keep_issued");
    const ann = await at("ann", TUE, other);
    expect(ann.plan.state).toBe("read_only");
    expect(await sendOffline(ann, inputOf(p, { marks }))).toEqual({ result: "refused", reason: "readOnly" });
    expect((await getRegister(ann, p.sessions[0].sessionId)).register).toBeNull();
    expect(await sendOffline(ann, arrived)).toMatchObject({ result: "sent", replay: true });
    expect(((await expectCode(prepareOffline(ann), "forbidden")) as { messageKey: string }).messageKey).toBe("error.planReadOnly");
  });
});

// ───────────── Device ─────────────

function memoryStore() {
  const items = new Map<string, unknown>();
  let broken = false;
  const store: OfflineStore = {
    get: async (n) => items.get(n),
    write: async ({ put = [], del = [] }) => {
      if (broken) throw new Error("disk full");
      for (const n of del) items.delete(n);
      for (const [n, v] of put) items.set(n, v);
    },
    clear: async () => items.clear(),
  };
  return { store, items, breakDisk: (b: boolean) => (broken = b) };
}

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-21T00:10:00Z"); // 07:10 in Phnom Penh
const END = Date.parse("2026-12-21T17:00:00Z");
const ME = { userId: "user-1", institutionId: "inst-1" };
const NAMES = ["Sok Dara", "Chan Lina"];

const pack = (over: Partial<OfflinePack> = {}, ids = ["s1", "s2"]): OfflinePack => ({
  ...ME,
  institutionName: "Synthetic School",
  slug: "synthetic",
  timezone: "Asia/Phnom_Penh",
  date: MON,
  serverNow: T0,
  expiresAt: END,
  submittedCount: 0,
  sessions: ids.map((id) => ({
    sessionId: id,
    label: `Class ${id}`,
    date: MON,
    startTime: "07:30:00",
    endTime: "08:00:00",
    baseVersion: 0,
    submitKey: `key-${id}-first`,
    learners: NAMES.map((displayName, i) => ({ personId: `p${i + 1}`, displayName, localName: null, studentNumber: `S-${i + 1}` })),
    marks: [],
  })),
  ...over,
});

describe("device copy", () => {
  let now: number;
  let mem: ReturnType<typeof memoryStore>;
  let vault: Vault;
  /** The same storage opened by a page that was closed and opened again. */
  const reopen = () => createVault({ store: mem.store, now: () => now });
  const ready = async (v = vault, viewer?: Parameters<Vault["load"]>[0]) => {
    const r = await v.load(viewer);
    if (r.kind !== "ready") throw new Error(`expected a pack, got ${r.kind}`);
    return r.pack;
  };
  const vaultError = async (p: Promise<unknown>) => p.then(() => "none", (e) => (e instanceof VaultError ? e.code : String(e)));
  const FULL = { p1: "present", p2: "absent" } as const;

  beforeEach(async () => {
    now = T0;
    mem = memoryStore();
    vault = reopen();
    await vault.save(pack());
  });

  it("stores nothing readable, under a key that can't be exported", async () => {
    await vault.setMarks("s1", { p1: "late" });
    const key = mem.items.get("key") as CryptoKey;
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
    const raw = [...mem.items].map(([n, v]) => n + (v instanceof CryptoKey ? "" : Buffer.from((v as { data: ArrayBuffer }).data).toString("latin1"))).join("|");
    for (const secret of [...NAMES, "S-1", "Class s1", "late", "Synthetic School", "user-1"]) expect(raw).not.toContain(secret);
    // Random bytes hold two given letters by chance now and then, so the short id is looked for in the names only.
    expect([...mem.items.keys()].join("|")).not.toContain("s1");
    // A record can't be read under another name, or changed.
    const k = await newKey();
    const sealed = await seal(k, "a", { x: 1 });
    expect(await unseal(k, "a", sealed)).toEqual({ x: 1 });
    await expect(unseal(k, "b", sealed)).rejects.toThrow();
  });

  it("keeps every confirmed mark when the page closes, and says when the disk refuses", async () => {
    await vault.setMarks("s1", { p1: "present" });
    expect((await ready(reopen())).sessions[0]).toMatchObject({ marks: { p1: "present" }, unsent: true, finished: false, marked: 1 });
    // Taps in quick succession all count.
    await Promise.all([vault.setMarks("s1", { p2: "late" }), vault.setMarks("s1", { p1: "absent" }), vault.setMarks("s2", { p1: "excused" })]);
    const p = await ready(reopen());
    expect(p.sessions.map((s) => s.marks)).toEqual([{ p1: "absent", p2: "late" }, { p1: "excused" }]);
    expect(p.unsent).toBe(2);
    mem.breakDisk(true);
    await expect(vault.setMarks("s1", { p1: "late" })).rejects.toThrow("disk full");
    mem.breakDisk(false);
    expect((await ready(reopen())).sessions[0].marks.p1).toBe("absent");
    // Someone who isn't on the list can't be marked, and an incomplete register can't be finished.
    expect((await vault.setMarks("s2", { stranger: "absent" })).marks).toEqual({ p1: "excused" });
    expect((await vault.setFinished("s2", true)).finished).toBe(false);
    expect((await vault.setFinished("s1", true)).finished).toBe(true);
  });

  it("deletes a pack without unsent marks at the end of the institution's day", async () => {
    now = END - 1;
    expect((await ready()).sessions).toHaveLength(2);
    now = END;
    expect(await vault.load()).toEqual({ kind: "empty" });
    expect(mem.items.size).toBe(0);
  });

  it("keeps unsent marks after the day without names, for 7 days, then says they are gone", async () => {
    await vault.setMarks("s1", FULL);
    await vault.setFinished("s1", true);
    now = END + HOUR;
    const p = await ready();
    expect(p.sessions).toHaveLength(1);
    expect(p.sessions[0]).toMatchObject({ label: "Class s1", learners: [], marked: 2, expired: true, unsent: true, deleteAt: T0 + MAX_UNSENT_DAYS * 24 * HOUR });
    expect(await vaultError(vault.setMarks("s1", { p1: "late" }))).toBe("expired");
    // Still sendable.
    expect((await vault.waiting())[0].input).toMatchObject({ finished: true, submitKey: "key-s1-first", marks: [{ personId: "p1", status: "present" }, { personId: "p2", status: "absent" }] });
    now = T0 + 7 * 24 * HOUR;
    const late = await ready();
    expect(late).toMatchObject({ sessions: [], notices: [{ kind: "tooOld", label: "Class s1", date: MON }] });
    await vault.dismissNotices();
    expect(mem.items.size).toBe(0);
  });

  it("measures the day with the server's clock and doesn't bring names back when the clock is set back", async () => {
    now = T0 - 5 * HOUR; // the phone is five hours slow
    await vault.save(pack());
    now = END - 5 * HOUR - 1;
    expect((await ready()).sessions).toHaveLength(2);
    await vault.setMarks("s1", { p1: "late" });
    now += 2;
    expect((await ready()).sessions[0].learners).toEqual([]);
    now = T0 - 48 * HOUR;
    expect((await ready()).sessions[0]).toMatchObject({ learners: [], expired: true, marks: { p1: "late" } });
  });

  it("is never shown to another account; another institution of the same person waits for its marks", async () => {
    await vault.setMarks("s1", FULL);
    expect(await vault.load({ userId: "user-1", institutionId: "inst-2" })).toEqual({ kind: "otherInstitution", institutionName: "Synthetic School", slug: "synthetic", unsent: 1 });
    expect(await vaultError(vault.save(pack({ institutionId: "inst-2" })))).toBe("otherInstitution");
    expect((await ready()).unsent).toBe(1);
    expect(await vault.load({ userId: "user-2", institutionId: "inst-1" })).toEqual({ kind: "otherUser" });
    expect(mem.items.size).toBe(0);
    expect(await vault.load({ userId: "user-2" })).toEqual({ kind: "empty" });
    expect(await vaultError(vault.setMarks("s1", { p1: "late" }))).toBe("gone"); // a page left open can't revive it

    await vault.save(pack());
    expect(await vault.load({ userId: "user-1", institutionId: "inst-2" })).toEqual({ kind: "empty" });
    expect(mem.items.size).toBe(0);
    // Saving for another person replaces everything, key included.
    await vault.save(pack());
    const key = mem.items.get("key");
    await vault.save(pack({ userId: "user-2" }, ["s3"]));
    expect((await ready()).sessions.map((s) => s.sessionId)).toEqual(["s3"]);
    expect(mem.items.get("key")).not.toBe(key);
  });

  it("is deleted when the person lost the workspace, on sign-out, and when it can't be read", async () => {
    await vault.setMarks("s1", FULL);
    expect(await vault.load({ userId: "user-1", memberOf: ["inst-2"] })).toEqual({ kind: "accessEnded", unsent: 1 });
    expect(mem.items.size).toBe(0);
    await vault.save(pack());
    await vault.wipe();
    expect(mem.items.size).toBe(0);
    await vault.save(pack());
    mem.items.set("key", await newKey());
    expect(await vault.load()).toEqual({ kind: "unreadable" });
    expect(mem.items.size).toBe(0);
  });

  it("preparing again keeps unsent marks, their version and their submit key", async () => {
    await vault.setMarks("s1", FULL);
    await vault.setFinished("s1", true);
    const next = pack({ serverNow: T0 + HOUR }, ["s2", "s1"]);
    next.sessions[1].submitKey = "key-s1-second";
    next.sessions[1].learners.push({ personId: "p3", displayName: "New Learner", localName: null, studentNumber: "S-3" });
    await vault.save(next);
    let s1 = (await ready()).sessions.find((s) => s.sessionId === "s1")!;
    // Same version: the class list is renewed, and the new learner has to be marked first.
    expect(s1).toMatchObject({ marks: FULL, submitKey: "key-s1-first", total: 3, finished: false, unsent: true });
    // The register moved on: everything stays as it was, so the server reports the conflict.
    next.sessions[1].baseVersion = 4;
    next.sessions[1].marks = [{ personId: "p1", status: "late" }];
    await vault.save(next);
    s1 = (await ready()).sessions.find((s) => s.sessionId === "s1")!;
    expect(s1).toMatchObject({ marks: FULL, baseVersion: 0, submitKey: "key-s1-first" });
    // Yesterday's unsent register is kept next to the new day's.
    now = END + 8 * HOUR;
    await vault.save(pack({ serverNow: now, expiresAt: END + 24 * HOUR }, ["s9"]));
    expect((await ready()).sessions.map((s) => [s.sessionId, s.unsent])).toEqual([["s1", true], ["s9", false]]);
  });

  describe("sending", () => {
    let sent: SendInput[];
    const go = (answer: SendResult | (() => Promise<SendResult>), over: Partial<SendOptions> = {}) => {
      const transport: Transport = async (_slug, input) => {
        sent.push(input);
        return typeof answer === "function" ? answer() : answer;
      };
      return sendWaiting({ vault, viewer: ME, transport, lock: localLock(), ...over });
    };
    const ok = (over: object = {}): SendResult => ({ result: "sent", draft: false, replay: false, version: 1, at: T0, left: 0, ...over });

    beforeEach(async () => {
      sent = [];
      await vault.setMarks("s1", FULL);
      await vault.setFinished("s1", true);
    });

    it("keeps the marks and the submit key when the answer is lost, and removes names once confirmed", async () => {
      const lost = await go(async () => {
        throw new Error("network");
      });
      expect(lost.map((r) => r.res.result)).toEqual(["unreachable"]);
      expect((await ready()).unsent).toBe(1);
      await go(ok({ replay: true }));
      expect(sent.map((s) => s.submitKey)).toEqual(["key-s1-first", "key-s1-first"]);
      expect(sent[1]).toEqual(sent[0]);
      expect((await ready()).sessions[0]).toMatchObject({ unsent: false, learners: [], marks: {}, sent: { draft: false } });
      expect(await go(ok())).toEqual([]); // nothing left to send
    });

    it("sends finished registers only when automatic, the rest as drafts on request", async () => {
      await vault.setMarks("s2", { p1: "late" });
      await go(ok(), { finishedOnly: true });
      expect(sent.map((s) => [s.sessionId, s.finished])).toEqual([["s1", true]]);
      await go(ok({ draft: true }));
      expect(sent[1]).toMatchObject({ sessionId: "s2", finished: false, marks: [{ personId: "p1", status: "late" }, { personId: "p2", status: null }] });
      expect((await ready()).sessions[1].sent?.draft).toBe(true);
    });

    it("keeps marks on a conflict, a changed list, a read-only workspace, a switched-off module and an ended session", async () => {
      const answers: SendResult[] = [
        { result: "conflict", submitted: true, rows: [] },
        { result: "roster", added: 1, removed: 0 },
        { result: "refused", reason: "readOnly" },
        { result: "refused", reason: "module" },
        { result: "refused", reason: "cancelled" },
        { result: "signIn" },
      ];
      for (const a of answers) {
        await go(a);
        expect((await ready()).sessions[0]).toMatchObject({ marks: FULL, unsent: true });
      }
      expect((await ready()).sessions[0].problem).toBe("cancelled");
      await go(ok({ draft: true }), { sessionId: "s1", asDraft: true });
      expect(sent.at(-1)).toMatchObject({ finished: false, submitKey: "key-s1-first" });
      // Keeping the server's register deletes only this one.
      await vault.setMarks("s2", { p1: "late" });
      await vault.remove("s2");
      expect((await ready()).sessions.map((s) => s.sessionId)).toEqual(["s1"]);
    });

    it("deletes the copy and leaves a notice when access was withdrawn", async () => {
      await go({ result: "refused", reason: "access" });
      let p = await ready();
      expect(p.sessions.map((s) => s.sessionId)).toEqual(["s2"]);
      expect(p.notices).toEqual([{ kind: "accessEnded", label: "Class s1", date: MON }]);
      await vault.setMarks("s2", FULL);
      await go({ result: "refused", reason: "workspace" });
      p = await ready();
      expect(p.sessions).toEqual([]);
      expect(p.notices).toHaveLength(2);
      expect(JSON.stringify(p)).not.toContain(NAMES[0]);
    });

    it("doesn't lose a mark changed while the older ones were on their way", async () => {
      await go(async () => {
        await vault.setMarks("s1", { p1: "late" });
        return ok({ version: 1 });
      });
      expect((await ready()).sessions[0]).toMatchObject({ unsent: true, marks: { p1: "late", p2: "absent" }, baseVersion: 1, submitKey: "key-s1-first" });
    });

    it("sends nothing for another account, and two tabs send once", async () => {
      const lock = localLock();
      const slow = async () => {
        await new Promise((r) => setTimeout(r, 5));
        return ok();
      };
      await Promise.all([go(slow, { lock }), go(slow, { lock })]);
      expect(sent).toHaveLength(1);
      await vault.setMarks("s2", FULL);
      expect(await go(ok(), { viewer: { userId: "user-2", institutionId: "inst-1" } })).toEqual([]);
      expect(sent).toHaveLength(1);
      expect(mem.items.size).toBe(0);
    });
  });
});

describe("offline page", () => {
  it("accepts only workspace addresses as the way back", () => {
    expect(returnPath("?from=%2Fw%2Fsunrise-demo%2Fattendance")).toBe("/w/sunrise-demo/attendance");
    for (const bad of ["//evil.example", "https://evil.example", "/w/../reset", "/w/a//b", "/reset/abc", "javascript:alert(1)", "/w/a?x=1"]) expect(returnPath(`?from=${encodeURIComponent(bad)}`)).toBeNull();
  });

  it("has every text it uses in both languages and loads no code or data later", () => {
    const files = ["src/app/offline/offline-app.tsx", "src/components/offline/session.tsx", "src/components/offline/guard.tsx", "src/components/offline/sign-out.tsx", "src/app/w/[slug]/attendance/offline-card.tsx"];
    for (const f of files) for (const [, key] of read(f).matchAll(/["'](offline\.[a-zA-Z.]+)["']/g)) for (const l of ["en", "km"] as const) expect(OFFLINE_MESSAGES[l][key], `${f}: ${key}`).toBeTruthy();
    const en = JSON.parse(read("messages/en/offline.json"));
    const km = JSON.parse(read("messages/km/offline.json"));
    const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [p + k] : keys(v, `${p}${k}.`)));
    expect(keys(km.offline)).toEqual(keys(en.offline));
    // The page's own code and what it imports: no lazy chunks, no server actions, no web storage.
    for (const f of ["src/app/offline/page.tsx", "src/app/offline/offline-app.tsx", "src/components/offline/session.tsx", ...fs.readdirSync(path.join(root, "src/lib/offline")).map((n) => `src/lib/offline/${n}`)]) {
      // One request is allowed: "can TamDan be reached?", headers only and without a session cookie.
      const code = read(f).replace(/\/\/.*$/gm, "").replace('fetch("/offline", { method: "HEAD", cache: "no-store", credentials: "omit" })', "");
      expect(code, f).not.toMatch(/\bimport\(|next\/dynamic|\/actions"|localStorage|sessionStorage|\bfetch\(/);
    }
  });
});

// ───────────── Service worker ─────────────

/** Runs public/sw.js with stand-ins for the browser's caches, network and events. */
function serviceWorker(network: (path: string, init?: { credentials?: string }) => Response) {
  const stores = new Map<string, Map<string, Response>>();
  const requests: { path: string; credentials?: string }[] = [];
  const abs = (r: string | { url: string }) => new URL(typeof r === "string" ? r : r.url, "https://tamdan.test").href;
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    const cache = {
      match: async (r: string | { url: string }) => m.get(abs(r))?.clone(),
      put: async (r: string | { url: string }, res: Response) => void m.set(abs(r), res),
      addAll: async (list: string[]) => {
        for (const u of list) m.set(abs(u), await fetchIt(u));
      },
    };
    return cache;
  };
  const caches = {
    open: async (n: string) => open(n),
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
    match: async (r: { url: string }) => {
      for (const m of stores.values()) if (m.has(abs(r))) return m.get(abs(r))!.clone();
    },
  };
  const fetchIt = async (r: string | { url: string }, init?: { credentials?: string }) => {
    const u = new URL(abs(r));
    requests.push({ path: u.pathname + u.search, credentials: init?.credentials });
    const res = network(u.pathname + u.search, init);
    Object.defineProperty(res, "type", { value: "basic" });
    return res;
  };
  const listeners: Record<string, (e: unknown) => void> = {};
  const self = { addEventListener: (n: string, f: (e: unknown) => void) => (listeners[n] = f), location: new URL("https://tamdan.test/sw.js"), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  class SwResponse extends Response {
    static redirect(url: string, status = 302) {
      return new Response(null, { status, headers: { location: url } });
    }
  }
  vm.runInNewContext(read("public/sw.js"), { self, caches, fetch: fetchIt, Response: SwResponse, URL, crypto, TextEncoder, Uint8Array, setTimeout, console });
  const wait = async (name: string, e: object = {}) => {
    let p: Promise<unknown> = Promise.resolve();
    listeners[name]({ ...e, waitUntil: (x: Promise<unknown>) => (p = x) });
    await p;
  };
  return {
    requests,
    start: async () => {
      await wait("install");
      await wait("activate");
    },
    /** undefined: the browser handles the request itself. */
    get: async (p: string, o: { mode?: string; method?: string; origin?: string } = {}): Promise<Response | undefined> => {
      let answer: Promise<Response> | undefined;
      listeners.fetch({ request: { url: new URL(p, o.origin ?? "https://tamdan.test").href, mode: o.mode ?? "cors", method: o.method ?? "GET" }, respondWith: (x: Promise<Response>) => (answer = Promise.resolve(x)) });
      const res = await answer;
      await new Promise((r) => setTimeout(r, 0)); // a copy may still be written
      return res;
    },
    ask: async (type: string) => {
      let reply: unknown;
      await wait("message", { data: { type }, ports: [{ postMessage: (x: unknown) => (reply = x) }] });
      return reply;
    },
    kept: () => [...stores].flatMap(([n, m]) => [...m.keys()].map((u) => [n.replace(/^(tamdan-offline-).*/, "$1*"), new URL(u).pathname + new URL(u).search])),
    age: (ms: number) => {
      for (const m of stores.values()) {
        const p = m.get("https://tamdan.test/offline");
        if (p) p.headers.set("x-tamdan-saved", String(Number(p.headers.get("x-tamdan-saved")) - ms));
      }
    },
  };
}

describe("service worker", () => {
  let build: string;
  let online: boolean;
  let missing: string | null;
  // The shape Next.js 16 gives a page: script tags, a stylesheet and escaped names in the page data.
  const html = () =>
    `<html><head><link rel="preload" href="/i18n/en-0123456789abcdef.json" as="fetch"/><link rel="stylesheet" href="/_next/static/chunks/${build}.css?dpl=1&amp;x=2" data-precedence="next"/><script src="/_next/static/chunks/main-${build}.js" async=""></script></head>` +
    `<body><div data-offline-page="1"></div><img src="/api/w/x/photo"/><script>self.__next_f.push([1,"2:I[1,[\\"/_next/static/chunks/page-${build}.js\\"],\\"OfflineApp\\"]\\n"])</script></body></html>`;
  const network = (p: string): Response => {
    if (!online) throw new TypeError("Failed to fetch");
    if (p === missing) return new Response("", { status: 404 });
    if (p === "/offline") return new Response(html(), { headers: { "content-type": "text/html", "x-frame-options": "DENY" } });
    if (p.includes(".css")) return new Response(`@font-face{src:url(../media/khmer.${build}.woff2) format("woff2")}@font-face{src:url("../media/latin.${build}.woff2")}`);
    return new Response(`content of ${p}`);
  };
  const assets = (b: string) => ["/i18n/en-0123456789abcdef.json", `/_next/static/chunks/${b}.css?dpl=1&x=2`, `/_next/static/chunks/main-${b}.js`, `/_next/static/chunks/page-${b}.js`, `/_next/static/media/khmer.${b}.woff2`, `/_next/static/media/latin.${b}.woff2`, "/offline"].sort();
  const offlineSet = (sw: ReturnType<typeof serviceWorker>) => sw.kept().filter(([n]) => n === "tamdan-offline-*").map(([, u]) => u).sort();
  let sw: ReturnType<typeof serviceWorker>;

  beforeEach(async () => {
    build = "aaa";
    online = true;
    missing = null;
    sw = serviceWorker(network);
    await sw.start();
  });

  it("keeps public files only: no page, API answer, action or foreign file", async () => {
    await sw.ask("keep-offline-page");
    await sw.get("/w/sunrise/attendance", { mode: "navigate" });
    await sw.get("/offline", { mode: "navigate" });
    await sw.get("/_next/static/chunks/other.js");
    for (const p of ["/w/sunrise/attendance?_rsc=1", "/api/w/sunrise/export", "/w/sunrise/students/1", "/offline?_rsc=1", "/_next/image?url=x"]) expect(await sw.get(p), p).toBeUndefined();
    expect(await sw.get("/w/sunrise/attendance", { method: "POST" })).toBeUndefined();
    expect(await sw.get("/_next/static/x.js", { origin: "https://elsewhere.test" })).toBeUndefined();
    for (const [, u] of sw.kept()) expect(u).toMatch(/^\/(_next\/static\/|i18n\/|icons\/|offline$)/);
  });

  it("stores the offline page anonymously with exactly the files it names, only after someone prepares", async () => {
    expect(await sw.ask("refresh-offline-page")).toBe(false);
    expect(offlineSet(sw)).toEqual([]);
    expect(await sw.ask("keep-offline-page")).toBe(true);
    expect(offlineSet(sw)).toEqual(assets("aaa"));
    expect(sw.requests.filter((r) => r.path === "/offline").every((r) => r.credentials === "omit")).toBe(true);
  });

  it("opens the offline page and its files without a connection", async () => {
    online = false;
    await expect(sw.get("/w/sunrise/attendance", { mode: "navigate" })).rejects.toThrow("Failed to fetch"); // as before, when nothing is kept
    online = true;
    await sw.ask("keep-offline-page");
    online = false;
    const away = await sw.get("/w/sunrise/attendance", { mode: "navigate" });
    expect([away!.status, away!.headers.get("location")]).toEqual([302, "/offline?from=%2Fw%2Fsunrise%2Fattendance"]);
    expect((await sw.get("/reset?token=secret", { mode: "navigate" }))!.headers.get("location")).toBe("/offline");
    const page = await sw.get("/offline?from=%2Fw%2Fsunrise", { mode: "navigate" });
    expect(await page!.text()).toBe(html());
    expect(page!.headers.get("x-frame-options")).toBe("DENY");
    for (const u of assets("aaa").filter((x) => x !== "/offline")) expect((await sw.get(u))!.ok, u).toBe(true);
  });

  it("moves to a new release as a whole, and keeps the last working set when a file is missing", async () => {
    await sw.ask("keep-offline-page");
    build = "bbb";
    expect(await sw.ask("refresh-offline-page")).toBe(true); // checked less than an hour ago
    expect(offlineSet(sw)).toEqual(assets("aaa"));
    sw.age(2 * HOUR);
    missing = "/_next/static/media/latin.bbb.woff2";
    expect(await sw.ask("refresh-offline-page")).toBe(true);
    expect(offlineSet(sw)).toEqual(assets("aaa"));
    missing = null;
    expect(await sw.ask("refresh-offline-page")).toBe(true);
    expect(offlineSet(sw)).toEqual(assets("bbb"));
    // A new service worker leaves the set alone.
    await sw.start();
    expect(offlineSet(sw)).toEqual(assets("bbb"));
  });

  it("refuses a page that isn't ours, such as a Wi-Fi sign-in page", async () => {
    const portal = serviceWorker(() => new Response("<html>Welcome to Free Wi-Fi</html>"));
    await portal.start();
    expect(await portal.ask("keep-offline-page")).toBe(false);
    expect(portal.kept().every(([, u]) => u.startsWith("/icons/"))).toBe(true);
  });
});
