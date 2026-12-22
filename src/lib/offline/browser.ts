// Browser parts of offline attendance: IndexedDB, Web Locks, messages between tabs and the
// service worker. No dynamic import() here: the offline page must have all its code in the HTML's
// own script list, because that list is what public/sw.js keeps.
import { createVault, localLock, type Lock, type OfflineStore, type Vault } from "./vault";

const DB = "tamdan-offline";
const ITEMS = "items";
const CHANNEL = "tamdan-offline";

export function offlineSupported(): boolean {
  return typeof indexedDB !== "undefined" && typeof crypto !== "undefined" && !!crypto.subtle && "serviceWorker" in navigator;
}

const fallback = localLock();
export const deviceLock: Lock = (name, fn) => (navigator.locks ? (navigator.locks.request(name, fn) as ReturnType<typeof fn>) : fallback(name, fn));

let opened: Promise<IDBDatabase | null> | null = null;

/** Opens the database; without `create`, null when this device never kept anything. */
async function openDb(create: boolean): Promise<IDBDatabase | null> {
  const db = await (opened ??= connect(create));
  // Joined an attempt that was only looking.
  return db ?? (create ? (opened = connect(true)) : null);
}

function connect(create: boolean): Promise<IDBDatabase | null> {
  return new Promise<IDBDatabase | null>((resolve, reject) => {
    const rq = indexedDB.open(DB, 1);
    let absent = false;
    rq.onupgradeneeded = () => {
      if (create) rq.result.createObjectStore(ITEMS);
      else {
        absent = true;
        rq.transaction!.abort(); // leaves no empty database behind
      }
    };
    rq.onsuccess = () => {
      const db = rq.result;
      const forget = () => {
        db.close();
        opened = null;
      };
      db.onversionchange = forget;
      db.onclose = forget;
      resolve(db);
    };
    rq.onerror = (e) => {
      if (!absent) return reject(rq.error);
      e.preventDefault();
      resolve(null);
    };
  }).then(
    (db) => {
      if (!db) opened = null;
      return db;
    },
    (e) => {
      opened = null;
      throw e;
    },
  );
}

function idbStore(db: () => Promise<IDBDatabase>): OfflineStore {
  const write = async (fn: (s: IDBObjectStore) => void) => {
    // "strict": complete means written to the disk, so "Saved on this device" is true.
    const tx = (await db()).transaction(ITEMS, "readwrite", { durability: "strict" });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("storage"));
      try {
        fn(tx.objectStore(ITEMS));
      } catch (e) {
        tx.abort(); // all or nothing
        reject(e);
      }
    });
  };
  return {
    async get(name) {
      const rq = (await db()).transaction(ITEMS).objectStore(ITEMS).get(name);
      return new Promise((resolve, reject) => {
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => reject(rq.error);
      });
    },
    write: ({ put = [], del = [] }) =>
      write((s) => {
        for (const n of del) s.delete(n);
        for (const [n, v] of put) s.put(v, n);
      }),
    clear: () => write((s) => void s.clear()),
  };
}

const page = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random());

function announce() {
  if (typeof BroadcastChannel === "undefined") return;
  const c = new BroadcastChannel(CHANNEL);
  c.postMessage(page);
  c.close();
}

/** Calls back when the device copy changes; `own` includes changes made by this page itself. */
export function onDeviceChange(fn: () => void, own: boolean): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const c = new BroadcastChannel(CHANNEL);
  c.onmessage = (e) => {
    if (own || e.data !== page) fn();
  };
  return () => c.close();
}

let vault: Vault | null = null;

/** The device copy. With create=false, null when this device keeps nothing (the usual case). */
export async function deviceVault(create: boolean): Promise<Vault | null> {
  if (!offlineSupported() || !(await openDb(create))) return null;
  vault ??= createVault({ store: idbStore(async () => (await openDb(true))!), lock: deviceLock, onChange: announce });
  return vault;
}

const within = <T>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/**
 * Asks the service worker to keep the offline page (public files only) and waits until the whole
 * set is stored. False when this browser can't do it or a file is missing.
 */
export async function keepOfflinePage(): Promise<boolean> {
  if (!("serviceWorker" in navigator)) return false;
  let reg = await navigator.serviceWorker.getRegistration();
  if (!reg && process.env.NODE_ENV === "production") reg = await navigator.serviceWorker.register("/sw.js");
  if (!reg) return false; // development without ?sw=1
  await reg.update().catch(() => {});
  const next = reg.installing ?? reg.waiting;
  if (next && next.state !== "activated")
    await within(
      15_000,
      new Promise<void>((r) =>
        next.addEventListener("statechange", () => {
          if (next.state === "activated" || next.state === "redundant") r();
        }),
      ),
    );
  const worker = reg.active;
  if (!worker) return false;
  const answer = new Promise<boolean>((resolve) => {
    const c = new MessageChannel();
    c.port1.onmessage = (e) => resolve(e.data === true);
    worker.postMessage({ type: "keep-offline-page" }, [c.port2]);
  });
  return (await within(90_000, answer)) === true;
}
