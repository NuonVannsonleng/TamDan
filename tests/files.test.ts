// Photos and uploads in a private file store instead of the database.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeOf, demoCtx, sectionByName, seeded } from "./acceptance/helpers";
import { startFileStore } from "./file-store";
import { systemQuery } from "@/server/db";
import type { WorkspaceCtx } from "@/server/access/context";
import { filesOutside, moveFilesOutside, prepareFileStore, sweepFiles } from "@/server/files";
import type { UserRow } from "@/server/services/accounts";
import { publishAnnouncement } from "@/server/services/announcements";
import { feedPhoto, listFeed, withdrawPost } from "@/server/services/feed";
import { submissionFile } from "@/server/services/submissions";
import { requestVerification, verificationDocument, withdrawVerification } from "@/server/services/verification";

const jpg = new Uint8Array(readFileSync("src/server/dev/photos/garden.jpg"));
const count = async (sql: string) => (await systemQuery<{ n: number }>(`select count(*)::int as n from ${sql}`))[0].n;
const listed = () => count("stored_files");
const older = () => systemQuery("update stored_files set created_at = now() - interval '2 hours'");

let store: Awaited<ReturnType<typeof startFileStore>>;
let owner: WorkspaceCtx, student: WorkspaceCtx, outsider: WorkspaceCtx, lotus: WorkspaceCtx;
let section: string;
let n = 0;
const post = (photos = [{ data: jpg }]) => publishAnnouncement(owner, { title: "Garden", body: "Beans.", audience: { sectionIds: [section] }, publishKey: `files-test-${++n}` }, photos);
const photoOf = async (id: string) => (await listFeed(owner)).posts.find((p) => p.id === id)!.photos[0]!.id;

beforeAll(async () => {
  await seeded();
  [owner, student] = await Promise.all(["owner", "student"].map((l) => demoCtx(`sunrise.${l}`, "sunrise-demo")));
  lotus = outsider = await demoCtx("lotus.owner", "lotus-demo");
  section = await sectionByName("sunrise-demo", "Grade 7A");
});
afterAll(() => store?.close());

describe("files outside the database", () => {
  it("stays in the database until somebody switches it on", async () => {
    expect(filesOutside()).toBe(false);
    await post();
    expect(await listed()).toBe(0);
  });

  it("prepares a private bucket and refuses a public one", async () => {
    store = await startFileStore();
    await prepareFileStore();
    expect(store.bucket).toEqual({ public: false });
    store.bucket = { public: true };
    await expect(prepareFileStore()).rejects.toThrow("public");
    store.bucket = { public: false };
  });

  it("moves older files, which stay readable for the same people only", async () => {
    const [f] = await systemQuery<{ id: string; data: Uint8Array }>("select id, data from submission_files where data is not null limit 1");
    const before = (await count("submission_files")) + (await count("announcement_photos")) + (await count("institution_verifications where status='open'"));
    expect(await moveFilesOutside()).toBe(before);
    expect(await count("submission_files where data is not null")).toBe(0);
    expect(store.objects.size).toBe(before);
    const teacher = await demoCtx("dara", "sunrise-demo");
    expect(Buffer.from((await submissionFile(teacher, f.id)).data).equals(Buffer.from(f.data))).toBe(true);
    expect(await codeOf(submissionFile(outsider, f.id))).toBe("not_found");
    expect(await moveFilesOutside()).toBe(0);
  });

  it("keeps a new photo outside, checks who asks, and deletes it with the post", async () => {
    const { id } = await post();
    const photo = await photoOf(id);
    const [row] = await systemQuery<{ data: unknown; file_key: string }>("select data, file_key from announcement_photos where id=$1", [photo]);
    expect(row.data).toBeNull();
    expect(row.file_key.startsWith(`${owner.institution.id}/`)).toBe(true);
    expect((await feedPhoto(student, photo)).length).toBe(store.objects.get(row.file_key)!.length);
    expect(await codeOf(feedPhoto(outsider, photo))).toBe("not_found");
    await withdrawPost(owner, id);
    expect(store.objects.has(row.file_key)).toBe(false);
    expect(await count(`stored_files where key='${row.file_key}'`)).toBe(0);
  });

  it("deletes the photo of a document with the answer", async () => {
    const size = store.objects.size;
    const { id } = await requestVerification(lotus, { registrationNumber: "DEMO-1", issuer: "Demo Office", contact: "office@example.test" }, jpg);
    expect(store.objects.size).toBe(size + 1);
    const [op] = await systemQuery<{ id: string }>("select id from users where is_platform_operator limit 1");
    const operator = { ...lotus.user, id: op.id, is_platform_operator: true } as unknown as UserRow;
    expect((await verificationDocument(operator, id)).length).toBeGreaterThan(1000);
    await withdrawVerification(lotus, id);
    expect(store.objects.size).toBe(size);
  });

  it("leaves nothing behind when the form is refused", async () => {
    const [size, rows] = [store.objects.size, await listed()];
    await expect(publishAnnouncement(owner, { title: "No", body: "No", audience: { sectionIds: ["00000000-0000-4000-8000-000000000000"] }, publishKey: "files-test-no" }, [{ data: jpg }])).rejects.toBeTruthy();
    expect([store.objects.size, await listed()]).toEqual([size, rows]);
  });

  it("saves nothing while the store is down, and tries deleting again later", async () => {
    const { id } = await post();
    const [size, posts] = [store.objects.size, await count("announcements")];
    store.down = true;
    await expect(post()).rejects.toMatchObject({ messageKey: "error.fileStore" });
    await expect(feedPhoto(owner, await photoOf(id))).rejects.toMatchObject({ messageKey: "error.fileStore" });
    await withdrawPost(owner, id); // the post goes at once, its photo follows
    store.down = false;
    expect(await count("announcements")).toBe(posts);
    expect(store.objects.size).toBe(size);
    expect(await sweepFiles()).toBe(0); // too new: a form could still be on its way
    await older();
    expect(await sweepFiles()).toBe(2);
    expect(store.objects.size).toBe(size - 1);
    expect(await listed()).toBe(store.objects.size);
    expect(await sweepFiles()).toBe(0); // files in use stay
  });

  it("refuses a row with both the file and a key, or neither", async () => {
    await expect(systemQuery("update announcement_photos set data='\\x01' where file_key is not null")).rejects.toThrow();
    await expect(systemQuery("update announcement_photos set file_key=null where file_key is not null")).rejects.toThrow();
  });
});
