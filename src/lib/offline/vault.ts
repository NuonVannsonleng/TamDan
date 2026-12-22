// The device copy of today's registers: what is stored, for how long, and who may see it.
// Framework-free: storage, clock and lock are passed in (browser.ts supplies IndexedDB and Web Locks).
// Rules (docs/OFFLINE.md):
// - Bound to one user and one institution. Another user's data is deleted unseen.
// - Learners' names disappear at the end of the institution's day. A register without unsent marks
//   disappears completely; unsent marks stay, without names, for at most MAX_UNSENT_DAYS.
// - Nothing with unsent marks disappears without a notice, except when another account signs in.
import { newKey, seal, unseal, type Sealed } from "./crypto";
import type { OfflineLearner, OfflineMark, OfflinePack, SendInput, SendResult } from "./types";

export const MAX_UNSENT_DAYS = 7;
const DAY = 86_400_000;

export interface OfflineStore {
  get(name: string): Promise<unknown>;
  /** All changes or none. Resolves only when they are on the disk. */
  write(change: { put?: [string, unknown][]; del?: string[] }): Promise<void>;
  clear(): Promise<void>;
}

/** Runs functions with the same name one after another. */
export type Lock = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

/** For one page only; browsers use Web Locks so that tabs exclude each other too. */
export function localLock(): Lock {
  const tails = new Map<string, Promise<unknown>>();
  return (name, fn) => {
    const run = (tails.get(name) ?? Promise.resolve()).then(fn, fn);
    tails.set(name, run.catch(() => {}));
    return run;
  };
}

export type VaultErrorCode = "gone" | "expired" | "otherInstitution";
export class VaultError extends Error {
  constructor(public code: VaultErrorCode) {
    super(code);
  }
}

export type SendProblem = "conflict" | "roster" | "module" | "readOnly" | "cancelled";
export type NoticeKind = "tooOld" | "accessEnded";
export interface Notice {
  kind: NoticeKind;
  label: string;
  date: string;
}

interface Meta {
  v: 1;
  userId: string;
  institutionId: string;
  institutionName: string;
  slug: string;
  timezone: string;
  preparedAt: number;
  /** Server clock minus device clock. */
  skew: number;
  /** Latest time seen, so that setting the clock back doesn't bring names back. */
  seen: number;
  records: { name: string; sessionId: string }[];
  notices: Notice[];
}

interface Rec {
  sessionId: string;
  label: string;
  date: string;
  startTime: string;
  endTime: string;
  expiresAt: number;
  baseVersion: number;
  submitKey: string;
  learners: OfflineLearner[];
  total: number;
  marks: Record<string, OfflineMark>;
  /** Changed on this device and not confirmed by the server. */
  unsent: boolean;
  finished: boolean;
  /** Counts changes, so an answer about older marks never clears newer ones. */
  rev: number;
  firstMarkedAt: number | null;
  problem: SendProblem | null;
  sent: { at: number; draft: boolean } | null;
}

export interface DeviceSession extends Omit<Rec, "rev" | "firstMarkedAt"> {
  marked: number;
  expired: boolean;
  /** When unsent marks are deleted for good. */
  deleteAt: number | null;
}

export interface DevicePack {
  userId: string;
  institutionId: string;
  institutionName: string;
  slug: string;
  timezone: string;
  preparedAt: number;
  sessions: DeviceSession[];
  unsent: number;
  notices: Notice[];
}

export interface Viewer {
  userId: string;
  /** The workspace that is open. */
  institutionId?: string;
  /** Every institution this person can open now. */
  memberOf?: string[];
}

export type LoadResult =
  | { kind: "empty" }
  /** The stored data could not be decrypted; it was deleted. */
  | { kind: "unreadable" }
  | { kind: "otherUser" }
  /** Same person, another institution, marks still waiting there. */
  | { kind: "otherInstitution"; institutionName: string; slug: string; unsent: number }
  | { kind: "accessEnded"; unsent: number }
  | { kind: "ready"; pack: DevicePack };

export interface ToSend {
  rev: number;
  input: SendInput;
}

interface Open {
  key: CryptoKey;
  meta: Meta;
  recs: Map<string, Rec>;
}

const isUnsent = (r: Rec) => r.unsent;
const allMarked = (r: Rec) => r.learners.every((l) => r.marks[l.personId]);
const notice = (kind: NoticeKind, r: Rec): Notice => ({ kind, label: r.label, date: r.date });

export function createVault({ store, now = Date.now, lock = localLock(), onChange }: { store: OfflineStore; now?: () => number; lock?: Lock; onChange?: () => void }) {
  const exclusive = <T>(fn: () => Promise<T>) => lock("tamdan-offline-vault", fn);

  async function readMeta(): Promise<{ key: CryptoKey; meta: Meta } | null> {
    const key = (await store.get("key")) as CryptoKey | undefined;
    if (!key) return null;
    return { key, meta: await unseal<Meta>(key, "meta", (await store.get("meta")) as Sealed) };
  }
  const readRec = async (key: CryptoKey, name: string) => unseal<Rec>(key, name, (await store.get(name)) as Sealed);

  async function open(): Promise<Open | null> {
    const m = await readMeta();
    if (!m) return null;
    const recs = new Map<string, Rec>();
    for (const r of m.meta.records) recs.set(r.name, await readRec(m.key, r.name));
    return { ...m, recs };
  }

  /** Writes meta and the given records together; records missing from meta are deleted. */
  async function commit(o: Open, changed: Iterable<string>, removed: string[] = []) {
    const put: [string, unknown][] = [["key", o.key], ["meta", await seal(o.key, "meta", o.meta)]];
    for (const name of changed) if (o.recs.has(name)) put.push([name, await seal(o.key, name, o.recs.get(name))]);
    await store.write({ put, del: removed });
  }

  function drop(o: Open, name: string, why?: NoticeKind) {
    const r = o.recs.get(name)!;
    if (why) o.meta.notices.push(notice(why, r));
    o.recs.delete(name);
    o.meta.records = o.meta.records.filter((x) => x.name !== name);
  }

  /** The server's clock as far as this device knows. */
  const clock = (m: Meta) => now() + m.skew;
  /** For hiding names: never runs backwards. */
  const shownUntilClock = (m: Meta) => Math.max(clock(m), m.seen);

  /** Applies the time limits. */
  async function tidy(o: Open): Promise<void> {
    const t = shownUntilClock(o.meta);
    const changed = new Set<string>();
    const removed: string[] = [];
    for (const [name, r] of [...o.recs]) {
      if (r.unsent && r.firstMarkedAt !== null && clock(o.meta) >= r.firstMarkedAt + MAX_UNSENT_DAYS * DAY) {
        drop(o, name, "tooOld");
        removed.push(name);
      } else if (t >= r.expiresAt) {
        if (!r.unsent) {
          drop(o, name);
          removed.push(name);
        } else if (r.learners.length) {
          r.learners = [];
          changed.add(name);
        }
      }
    }
    const stale = t - o.meta.seen > 60_000;
    if (t > o.meta.seen) o.meta.seen = t;
    if (!o.recs.size && !o.meta.notices.length) await store.clear();
    else if (changed.size || removed.length || stale) await commit(o, changed, removed);
  }

  function view(o: Open): DevicePack {
    const { userId, institutionId, institutionName, slug, timezone, preparedAt, notices } = o.meta;
    const t = shownUntilClock(o.meta);
    const sessions = o.meta.records.map(({ name }) => toView(o.recs.get(name)!, t));
    return { userId, institutionId, institutionName, slug, timezone, preparedAt, notices, sessions, unsent: sessions.filter((s) => s.unsent).length };
  }
  function toView({ rev: _rev, firstMarkedAt, ...r }: Rec, t: number): DeviceSession {
    return { ...r, marked: Object.keys(r.marks).length, expired: t >= r.expiresAt, deleteAt: r.unsent && firstMarkedAt !== null ? firstMarkedAt + MAX_UNSENT_DAYS * DAY : null };
  }

  /** Changes one register. Fails when it was sent, deleted or has expired meanwhile, for example in another tab. */
  async function change(sessionId: string, fn: (r: Rec, t: number) => void): Promise<DeviceSession> {
    const s = await exclusive(async () => {
      const m = await readMeta();
      const entry = m?.meta.records.find((x) => x.sessionId === sessionId);
      if (!m || !entry) throw new VaultError("gone");
      const r = await readRec(m.key, entry.name);
      const t = shownUntilClock(m.meta);
      fn(r, clock(m.meta));
      if (t > m.meta.seen) m.meta.seen = t;
      await commit({ ...m, recs: new Map([[entry.name, r]]) }, [entry.name]);
      return toView(r, t);
    });
    onChange?.();
    return s;
  }
  function assertEditable(r: Rec, t: number) {
    if (r.sent) throw new VaultError("gone");
    if (t >= r.expiresAt || (r.total > 0 && !r.learners.length)) throw new VaultError("expired");
  }

  return {
    /**
     * Opens the device copy for this person and applies the limits. Without a viewer (the offline
     * page, which can't ask the server who is there) only the time limits apply.
     */
    async load(viewer?: Viewer): Promise<LoadResult> {
      let cleared = false;
      const result = await exclusive(async (): Promise<LoadResult> => {
        const clear = async () => {
          await store.clear();
          cleared = true;
        };
        let o: Open | null;
        try {
          o = await open();
        } catch {
          await clear();
          return { kind: "unreadable" };
        }
        if (!o) return { kind: "empty" };
        if (viewer && o.meta.userId !== viewer.userId) {
          await clear();
          return { kind: "otherUser" };
        }
        await tidy(o);
        const unsent = [...o.recs.values()].filter(isUnsent).length;
        if (viewer?.memberOf && !viewer.memberOf.includes(o.meta.institutionId)) {
          await clear();
          return { kind: "accessEnded", unsent };
        }
        if (viewer?.institutionId && viewer.institutionId !== o.meta.institutionId) {
          if (unsent) return { kind: "otherInstitution", institutionName: o.meta.institutionName, slug: o.meta.slug, unsent };
          await clear();
          return { kind: "empty" };
        }
        return o.recs.size || o.meta.notices.length ? { kind: "ready", pack: view(o) } : { kind: "empty" };
      });
      if (cleared) onChange?.();
      return result;
    },

    /**
     * Keeps a fresh pack. Registers with unsent marks stay as they are unless the server's register
     * hasn't moved, in which case only their class list is refreshed.
     */
    async save(pack: OfflinePack): Promise<DevicePack> {
      const saved = await exclusive(async () => {
        const old = await open().catch(() => null);
        const mine = old && old.meta.userId === pack.userId ? old : null;
        const waiting = new Map([...(mine?.recs.values() ?? [])].filter(isUnsent).map((r) => [r.sessionId, r]));
        if (mine && waiting.size && mine.meta.institutionId !== pack.institutionId) throw new VaultError("otherInstitution");
        const recs: Rec[] = pack.sessions.map((s) => {
          const w = waiting.get(s.sessionId);
          waiting.delete(s.sessionId);
          if (w && w.baseVersion !== s.baseVersion) return w; // the server will report the conflict
          const { marks, ...rest } = s;
          const fresh = Object.fromEntries(marks.map((m) => [m.personId, m.status]));
          const r: Rec = {
            ...rest,
            expiresAt: pack.expiresAt,
            total: s.learners.length,
            marks: w ? Object.fromEntries(Object.entries(w.marks).filter(([id]) => s.learners.some((l) => l.personId === id))) : fresh,
            submitKey: w?.submitKey ?? s.submitKey,
            unsent: !!w,
            finished: false,
            rev: w ? w.rev + 1 : 0,
            firstMarkedAt: w?.firstMarkedAt ?? null,
            problem: null,
            sent: null,
          };
          r.finished = !!w?.finished && allMarked(r);
          return r;
        });
        recs.unshift(...waiting.values());
        const o: Open = {
          key: await newKey(),
          meta: {
            v: 1,
            userId: pack.userId,
            institutionId: pack.institutionId,
            institutionName: pack.institutionName,
            slug: pack.slug,
            timezone: pack.timezone,
            preparedAt: pack.serverNow,
            skew: pack.serverNow - now(),
            seen: pack.serverNow,
            records: [],
            notices: mine?.meta.notices ?? [],
          },
          recs: new Map(),
        };
        for (const r of recs) {
          const name = `r-${crypto.randomUUID()}`;
          o.meta.records.push({ name, sessionId: r.sessionId });
          o.recs.set(name, r);
        }
        // Another person's or an unreadable copy goes first and completely.
        if (!mine) await store.clear();
        await commit(o, o.recs.keys(), mine ? mine.meta.records.map((x) => x.name) : []);
        return view(o);
      });
      onChange?.();
      return saved;
    },

    /** Resolves when the marks are on the disk, encrypted. */
    setMarks: (sessionId: string, marks: Record<string, OfflineMark>) =>
      change(sessionId, (r, t) => {
        assertEditable(r, t);
        for (const l of r.learners) if (marks[l.personId]) r.marks[l.personId] = marks[l.personId];
        r.unsent = true;
        r.rev++;
        r.firstMarkedAt ??= t;
        r.problem = null;
      }),

    /** Finished registers are submitted; the others are sent as drafts. */
    setFinished: (sessionId: string, finished: boolean) =>
      change(sessionId, (r, t) => {
        assertEditable(r, t);
        r.finished = finished && allMarked(r);
        r.unsent ||= r.finished;
        r.rev++;
        r.firstMarkedAt ??= t;
      }),

    async waiting(): Promise<ToSend[]> {
      return exclusive(async () => {
        const o = await open();
        if (!o) return [];
        return o.meta.records
          .map(({ name }) => o.recs.get(name)!)
          .filter(isUnsent)
          .map((r) => {
            const ids = r.learners.length ? r.learners.map((l) => l.personId) : Object.keys(r.marks);
            return {
              rev: r.rev,
              input: {
                userId: o.meta.userId,
                institutionId: o.meta.institutionId,
                sessionId: r.sessionId,
                baseVersion: r.baseVersion,
                submitKey: r.submitKey,
                finished: r.finished,
                marks: ids.map((personId) => ({ personId, status: r.marks[personId] ?? null })),
              },
            };
          });
      });
    },

    /** Records the server's answer about the marks of revision `rev`. */
    async settle(sessionId: string, rev: number, res: SendResult): Promise<void> {
      await exclusive(async () => {
        if (res.result === "signIn") return;
        const o = await open();
        const name = o?.meta.records.find((x) => x.sessionId === sessionId)?.name;
        if (!o || !name) return;
        if (res.result === "refused" && res.reason === "account") return void (await store.clear());
        if (res.result === "refused" && (res.reason === "workspace" || res.reason === "access")) {
          const gone = res.reason === "workspace" ? [...o.recs.keys()] : [name];
          for (const n of gone) drop(o, n, o.recs.get(n)!.unsent ? "accessEnded" : undefined);
          return commit(o, [], gone);
        }
        const r = o.recs.get(name)!;
        if (res.result === "sent") {
          r.baseVersion = res.version;
          r.problem = null;
          if (r.rev === rev) {
            r.unsent = false;
            r.learners = [];
            r.marks = {};
            r.sent = { at: res.at, draft: res.draft };
          }
        } else if (res.result === "refused") r.problem = res.reason as SendProblem;
        else r.problem = res.result;
        await commit(o, [name]);
      });
      onChange?.();
    },

    /** Deletes one register because its teacher said so. */
    async remove(sessionId: string): Promise<void> {
      await exclusive(async () => {
        const o = await open();
        const name = o?.meta.records.find((x) => x.sessionId === sessionId)?.name;
        if (!o || !name) return;
        drop(o, name);
        if (o.recs.size || o.meta.notices.length) await commit(o, [], [name]);
        else await store.clear();
      });
      onChange?.();
    },

    async dismissNotices(): Promise<void> {
      await exclusive(async () => {
        const o = await open();
        if (!o) return;
        o.meta.notices = [];
        if (o.recs.size) await commit(o, []);
        else await store.clear();
      });
      onChange?.();
    },

    /** Deletes everything, the key included. Works even when the data can't be read. */
    async wipe(): Promise<void> {
      await exclusive(() => store.clear());
      onChange?.();
    },
  };
}

export type Vault = ReturnType<typeof createVault>;
