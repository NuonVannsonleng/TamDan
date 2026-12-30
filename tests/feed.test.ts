// School feed: who sees a post and its photos, hearts, taking a post back, hidden photo data, and
// the numbers on the home screen.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { seeded, demoCtx, sectionByName, codeOf, TODAY } from "./acceptance/helpers";
import { systemQuery } from "@/server/db";
import { cleanJpeg } from "@/server/jpeg";
import { timeAgo } from "@/lib/ago";
import type { WorkspaceCtx } from "@/server/access/context";
import { listInbox, publishAnnouncement } from "@/server/services/announcements";
import { feedPhoto, listFeed, MAX_PHOTOS, setHeart, withdrawPost } from "@/server/services/feed";
import { attendanceTrend, todos } from "@/server/services/home";
import { sessionsOn } from "@/server/services/attendance";
import { listInvoices } from "@/server/services/fees";
import { seedShowcase } from "@/server/dev/seed-showcase";

const jpg = new Uint8Array(readFileSync("src/server/dev/photos/garden.jpg"));
const SECRET = "GPS 11.5564 104.9282";
/** The same picture as a phone would send it: a hidden block near the start and data after the end. */
function withHiddenData(b: Uint8Array) {
  const text = Buffer.from(`Exif\0\0${SECRET}`);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, text.length + 2]), text]);
  return new Uint8Array(Buffer.concat([b.subarray(0, 2), app1, b.subarray(2), Buffer.from(SECRET)]));
}
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(s);

describe("photos", () => {
  it("cuts out the place and everything else hidden, and keeps the picture", () => {
    const dirty = withHiddenData(jpg);
    expect(has(dirty, SECRET)).toBe(true);
    const c = cleanJpeg(dirty)!;
    expect(has(c.data, SECRET)).toBe(false);
    expect([c.width, c.height]).toEqual([1200, 900]);
    expect(Buffer.from(c.data).equals(Buffer.from(cleanJpeg(jpg)!.data))).toBe(true);
  });
  it("refuses anything that isn't a whole JPEG", () => {
    expect(cleanJpeg(new Uint8Array())).toBeNull();
    expect(cleanJpeg(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(cleanJpeg(jpg.subarray(0, jpg.length - 200))).toBeNull();
  });
});

describe("school feed", () => {
  let owner: WorkspaceCtx, student: WorkspaceCtx, parent: WorkspaceCtx, outsider: WorkspaceCtx, sub: WorkspaceCtx;
  let id: string, photoId: string;

  beforeAll(async () => {
    await seeded();
    [owner, student, parent, sub] = await Promise.all(["owner", "student", "guardian", "substitute"].map((l) => demoCtx(`sunrise.${l}`, "sunrise-demo")));
    outsider = await demoCtx("lotus.owner", "lotus-demo");
    const sec = await sectionByName("sunrise-demo", "Grade 7A");
    ({ id } = await publishAnnouncement(owner, { title: "Garden", body: "Beans.", audience: { sectionIds: [sec] }, publishKey: "feed-test-1" }, [{ data: withHiddenData(jpg), alt: " Beds " }]));
    photoId = (await listFeed(owner)).posts.find((p) => p.id === id)!.photos[0]!.id;
  });

  it("shows a post to its author and its audience, and to nobody else", async () => {
    const mine = (await listFeed(owner)).posts.find((p) => p.id === id)!;
    expect(mine).toMatchObject({ inbox_id: null, unread: false, can_remove: true, photos: [{ width: 1200, height: 900, alt: "Beds" }] });
    expect((await listFeed(student)).posts.find((p) => p.id === id)).toMatchObject({ unread: true, can_remove: false });
    expect((await listFeed(parent)).posts.some((p) => p.id === id)).toBe(true);
    for (const c of [sub, outsider]) expect((await listFeed(c)).posts.some((p) => p.id === id)).toBe(false);
  });

  it("guards the photo, even with a direct link", async () => {
    const seen = await feedPhoto(student, photoId);
    expect(has(seen, SECRET)).toBe(false);
    for (const c of [sub, outsider]) {
      expect(await codeOf(feedPhoto(c, photoId))).toBe("not_found");
      expect(await codeOf(setHeart(c, id, true))).toBe("not_found");
    }
    expect(await codeOf(feedPhoto(student, "nonsense"))).toBe("not_found");
  });

  it("refuses too many photos and broken ones, and publishes nothing then", async () => {
    const post = (photos: { data: Uint8Array }[]) => publishAnnouncement(owner, { title: "No", body: "No", audience: {}, publishKey: "feed-test-2" }, photos);
    expect(await codeOf(post(Array.from({ length: MAX_PHOTOS + 1 }, () => ({ data: jpg }))))).toBe("validation");
    expect(await codeOf(post([{ data: jpg.subarray(0, 900) }]))).toBe("validation");
    expect((await listFeed(owner)).posts.some((p) => p.title === "No")).toBe(false);
  });

  it("counts each person's heart once", async () => {
    await setHeart(student, id, true);
    expect(await setHeart(student, id, true)).toEqual({ hearts: 1, hearted: true });
    expect(await setHeart(parent, id, true)).toEqual({ hearts: 2, hearted: true });
    expect(await setHeart(student, id, false)).toEqual({ hearts: 1, hearted: false });
  });

  it("goes on with older posts without repeating any", async () => {
    for (let i = 0; i < 9; i++) await publishAnnouncement(owner, { title: `Page ${i}`, body: "x", audience: {}, publishKey: `feed-page-${i}` });
    const a = await listFeed(owner);
    expect([a.posts.length, a.more]).toEqual([8, true]);
    const b = await listFeed(owner, a.posts.at(-1)!.id);
    expect(b.posts.length).toBeGreaterThan(0);
    expect(new Set([...a.posts, ...b.posts].map((p) => p.id)).size).toBe(a.posts.length + b.posts.length);
  });

  it("takes a post back everywhere, even when the school is read-only", async () => {
    expect(await codeOf(withdrawPost(student, id))).toBe("forbidden");
    expect(await codeOf(withdrawPost(outsider, id))).toBe("not_found");
    await systemQuery("alter table subscription_periods disable trigger keep_issued");
    await systemQuery("update subscription_periods set starts_on='2020-01-01', ends_on='2020-12-31' where institution_id=$1 and kind='paid'", [owner.institution.id]);
    await systemQuery("update subscription_periods set starts_on='2019-01-01', ends_on='2019-02-01' where institution_id=$1 and kind='trial'", [owner.institution.id]);
    await systemQuery("alter table subscription_periods enable trigger keep_issued");
    owner = await demoCtx("sunrise.owner", "sunrise-demo");
    expect(owner.plan.state).toBe("read_only");
    expect(await codeOf(publishAnnouncement(owner, { title: "No", body: "No", audience: {}, publishKey: "feed-test-3" }))).toBe("forbidden");
    await withdrawPost(owner, id);
    await withdrawPost(owner, id);
    expect((await listFeed(student)).posts.some((p) => p.id === id)).toBe(false);
    expect((await listInbox(student)).some((i) => i.announcement_id === id)).toBe(false);
    expect(await codeOf(feedPhoto(owner, photoId))).toBe("not_found");
    expect(await systemQuery("select 1 as x from announcement_photos where announcement_id=$1", [id])).toHaveLength(0);
  });
});

describe("home screen numbers", () => {
  beforeAll(seeded);

  it("match the pages they open", async () => {
    const f = await demoCtx("sunrise.finance", "sunrise-demo");
    const overdue = (await listInvoices(f, { filter: "overdue" })).total;
    expect((await todos(f)).find((x) => x.key === "overdue")?.count ?? 0).toBe(overdue);
    const o = await demoCtx("sunrise.owner", "sunrise-demo");
    const list = await todos(o, (await sessionsOn(o, TODAY)).filter((s) => s.status === "scheduled" && s.register_status !== "submitted"));
    expect(list.every((x) => x.count > 0 && x.path.startsWith("/"))).toBe(true);
    expect(list.map((x) => !!x.late)).toEqual([...list.map((x) => !!x.late)].sort((a, b) => Number(b) - Number(a)));
  });

  it("don't show a parent or a student the school's work", async () => {
    for (const who of ["student", "guardian"]) {
      const keys = (await todos(await demoCtx(`sunrise.${who}`, "sunrise-demo"))).map((x) => x.key);
      expect(keys.filter((k) => k !== "assignments")).toEqual([]);
    }
  });

  it("fills the demo school once, however often it runs", async () => {
    const count = async () =>
      (await systemQuery<{ posts: number; photos: number; regs: number; scores: number; ticks: number; asked: number }>(
        "select (select count(*)::int from announcements where publish_key like 'showcase-%') posts, (select count(*)::int from announcement_photos) photos, (select count(*)::int from attendance_registers where status='submitted') regs, (select count(*)::int from assessment_results) scores, (select count(*)::int from institution_verifications where status='verified') ticks, (select count(*)::int from institution_verifications where status='open') asked",
      ))[0]!;
    const before = await count();
    await seedShowcase({ today: TODAY });
    const first = await count();
    expect(first).toMatchObject({ posts: 3, photos: 4, ticks: 2, asked: 1 });
    expect(first.regs).toBeGreaterThan(before.regs);
    expect(first.scores).toBeGreaterThan(before.scores);
    await seedShowcase({ today: TODAY });
    expect(await count()).toEqual(first);
    const trend = await attendanceTrend(await demoCtx("sunrise.owner", "sunrise-demo"));
    expect(trend.length).toBeGreaterThan(5);
    expect(trend.map((d) => d.date)).toEqual(trend.map((d) => d.date).sort());
    for (const d of trend) expect(d.attended + d.absent).toBe(d.eligible);
  });
});

describe("timeAgo", () => {
  it("says minutes, hours and days, then the date", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const at = (iso: string) => timeAgo("en", new Date(iso), "Asia/Phnom_Penh", "Just now", now);
    expect(at("2026-12-24T11:59:40Z")).toBe("Just now");
    expect(at("2026-12-24T11:45:00Z")).toMatch(/15/);
    expect(at("2026-12-24T09:00:00Z")).toMatch(/3/);
    expect(at("2026-11-02T09:00:00Z")).toMatch(/2 Nov|Nov 2/);
  });
});
