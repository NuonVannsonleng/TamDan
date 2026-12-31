// Where photos and uploads are kept: in the database (default), or in a private bucket of Supabase
// Storage when TAMDAN_FILES=supabase. The bucket is never public and browsers never get its address:
// every file goes through the app, which checks who is asking each time.
//
// A row that uses a file holds either the bytes or the key. Reading looks at the row, not at the
// setting, so older files stay readable after the setting changes (scripts/files.ts moves them).
import { randomUUID } from "node:crypto";
import { systemQuery } from "./db";
import { AppError } from "./errors";

const BUCKET = "tamdan-files";
const TIMEOUT_MS = 20_000;

/** What a row keeps: exactly one of the two. */
export interface Stored {
  data: Uint8Array | null;
  key: string | null;
}

export const filesOutside = () => process.env.TAMDAN_FILES === "supabase";

async function call(method: string, path: string, body?: Uint8Array | object): Promise<Response> {
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error("The file store needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const bytes = body instanceof Uint8Array;
  return fetch(`${url.replace(/\/+$/, "")}/storage/v1/${path}`, {
    method,
    headers: {
      apikey: secret,
      authorization: `Bearer ${secret}`,
      // Never the real type: if a file ever leaked by address, a browser would save it, not run it.
      ...(body ? { "content-type": bytes ? "application/octet-stream" : "application/json" } : {}),
    },
    body: bytes ? (body as BodyInit) : body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
    redirect: "error",
  });
}

const objectPath = (key: string) => `object/${BUCKET}/${key.split("/").map(encodeURIComponent).join("/")}`;
const unavailable = () => new AppError("conflict", "error.fileStore");

export async function uploadFile(key: string, data: Uint8Array): Promise<void> {
  const r = await call("POST", objectPath(key), data);
  if (!r.ok) throw new Error(`file store answered ${r.status} to an upload`);
}

/** The file, or null when the store says it doesn't have it. */
export async function downloadFile(key: string): Promise<Uint8Array | null> {
  const r = await call("GET", objectPath(key));
  if (r.ok) return new Uint8Array(await r.arrayBuffer());
  const said = await r.text();
  if (r.status === 404 || /not.?found/i.test(said)) return null;
  throw new Error(`file store answered ${r.status} to a download`);
}

/** Deletes files nobody uses any more. If the store can't be reached now, sweepFiles tries again later. */
export async function removeFiles(keys: (string | null | undefined)[]): Promise<void> {
  const list = keys.filter((k): k is string => !!k);
  if (!list.length) return;
  try {
    const r = await call("DELETE", `object/${BUCKET}`, { prefixes: list });
    if (!r.ok) throw new Error(`status ${r.status}`);
    await systemQuery("delete from stored_files where key = any($1)", [list]);
  } catch (e) {
    console.error("[files] could not delete, will try again:", (e as Error).message);
  }
}

/**
 * Put files away, then let `save` write the rows that use them. When it fails, the files go again.
 * Call this after the cheap checks (role, size, type), and outside a database transaction: an upload
 * takes time, and nobody else should wait for it.
 */
export async function withFiles<T>(institutionId: string, files: Uint8Array[], save: (stored: Stored[]) => Promise<T>): Promise<T> {
  if (!filesOutside() || !files.length) return save(files.map((data) => ({ data, key: null })));
  const keys = files.map(() => `${institutionId}/${randomUUID()}`);
  try {
    await systemQuery("insert into stored_files (key, bytes) select * from unnest($1::text[], $2::int[])", [keys, files.map((f) => f.length)]);
    await Promise.all(keys.map((k, i) => uploadFile(k, files[i])));
  } catch (e) {
    console.error("[files] upload failed:", (e as Error).message);
    await removeFiles(keys);
    throw unavailable();
  }
  try {
    return await save(keys.map((key) => ({ data: null, key })));
  } catch (e) {
    // A refusal is certain. After anything else, such as a lost connection, the row may have been
    // saved: sweepFiles looks at that later, so a file in use is never deleted here.
    if (e instanceof AppError) await removeFiles(keys);
    throw e;
  }
}

/** The bytes of a file whose row was just read, after access was checked. */
export async function readStored(row: { data: Uint8Array | null; file_key: string | null }): Promise<Uint8Array> {
  if (row.data) return row.data;
  let data: Uint8Array | null = null;
  try {
    data = await downloadFile(row.file_key!);
  } catch (e) {
    console.error("[files] download failed:", (e as Error).message);
    throw unavailable();
  }
  if (!data) {
    console.error("[files] a file is missing from the store");
    throw new AppError("not_found", "error.notFound");
  }
  return data;
}

const IN_USE = `exists (select 1 from submission_files x where x.file_key=f.key)
  or exists (select 1 from announcement_photos x where x.file_key=f.key)
  or exists (select 1 from institution_verifications x where x.document_key=f.key)`;

/** Leftovers: files no row uses. An hour of patience, because a form may still be on its way. */
export async function sweepFiles(): Promise<number> {
  if (!filesOutside()) return 0;
  const left = await systemQuery<{ key: string }>(`select f.key from stored_files f where f.created_at < now() - interval '1 hour' and not (${IN_USE}) order by f.created_at limit 200`);
  await removeFiles(left.map((f) => f.key));
  return left.length;
}

/** Creates the private bucket when it isn't there, and refuses one that is public. */
export async function prepareFileStore(): Promise<void> {
  let r = await call("GET", `bucket/${BUCKET}`);
  if (!r.ok) {
    const made = await call("POST", "bucket", { id: BUCKET, name: BUCKET, public: false, file_size_limit: 5_000_000 });
    if (!made.ok) throw new Error(`The file store could not be prepared (status ${made.status}).`);
    r = await call("GET", `bucket/${BUCKET}`);
  }
  const b = (await r.json()) as { public?: boolean };
  if (b.public !== false) throw new Error(`The bucket ${BUCKET} is public. Make it private first.`);
}

const PLACES = [
  { table: "submission_files", data: "data", key: "file_key" },
  { table: "announcement_photos", data: "data", key: "file_key" },
  { table: "institution_verifications", data: "document", key: "document_key" },
] as const;

/** Moves files that are still in the database, one by one: upload, read back, compare, then switch the row. */
export async function moveFilesOutside(): Promise<number> {
  let moved = 0;
  for (const p of PLACES)
    for (;;) {
      const [row] = await systemQuery<{ id: string; institution_id: string; bytes: Uint8Array }>(`select id, institution_id, ${p.data} as bytes from ${p.table} where ${p.data} is not null limit 1`);
      if (!row) break;
      const key = `${row.institution_id}/${randomUUID()}`;
      await systemQuery("insert into stored_files (key, bytes) values ($1,$2)", [key, row.bytes.length]);
      await uploadFile(key, row.bytes);
      const back = await downloadFile(key);
      if (!back || !Buffer.from(back).equals(Buffer.from(row.bytes))) throw new Error("A file came back different from the store. Nothing was removed from the database.");
      const done = await systemQuery(`update ${p.table} set ${p.data}=null, ${p.key}=$2 where id=$1 and ${p.data} is not null returning id`, [row.id, key]);
      if (done.length) moved++;
      else await removeFiles([key]); // deleted or decided in the meantime
    }
  return moved;
}
