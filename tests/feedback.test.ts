// Feedback goes to TamDan, comes back as an answer, and stays away from the school.
import { beforeAll, describe, expect, it } from "vitest";
import { systemQuery } from "@/server/db";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import type { UserRow } from "@/server/services/accounts";
import { copyOfAccount } from "@/server/services/account-data";
import { listInbox, unreadCount } from "@/server/services/announcements";
import { answerFeedback, closeFeedback, countOpenFeedback, myFeedback, operatorFeedback, sendFeedback, tidyFeedback } from "@/server/services/feedback";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { deviceOf, pageOf } from "@/lib/feedback";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
let owner: UserRow;
let operator: UserRow;
let school: WorkspaceCtx;
let other: WorkspaceCtx;
let teacher: WorkspaceCtx;
let n = 0;
const send = (ctx: WorkspaceCtx, over: Record<string, unknown> = {}) => sendFeedback(ctx, { kind: "problem", message: `Message ${++n}`, page: `/w/${ctx.institution.slug}/attendance`, requestKey: `request-${n}`, ...over }, { userAgent: PHONE, locale: "km" });
const waiting = async () => (await operatorFeedback(operator, { filter: "open" })).rows;

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Feedback Owner");
  operator = await makeUser("Feedback Operator");
  await systemQuery("update users set is_platform_operator=true where id=$1", [operator.id]);
  operator = { ...operator, is_platform_operator: true };
  await makeInstitution(owner, "feedback-a");
  await makeInstitution(owner, "feedback-b");
  school = await ctxFor(owner, "feedback-a");
  other = await ctxFor(owner, "feedback-b");
  const u = await makeUser("Quiet Teacher");
  const inv = await createInvitation(school, { email: u.email, displayName: "Quiet Teacher", role: "teacher" });
  await acceptInvitation(u, tokenOf(inv.link));
  teacher = await ctxFor(u, "feedback-a");
});

describe("what is sent along", () => {
  it("names the kind of page, never the record or the search", () => {
    expect(pageOf("/w/my-school/students/3f2b1c00-0000-4000-8000-000000000000/edit?q=Sok")).toBe("/students/…/edit");
    expect(pageOf("/w/my-school/learners/Sok%20Dara")).toBe("/learners/…");
    expect(pageOf("/w/my-school")).toBe("/");
    expect(pageOf("/" + "a/".repeat(500)).length).toBeLessThanOrEqual(200);
  });
  it("names the browser and system without versions", () => {
    expect(deviceOf(PHONE)).toBe("Safari, iPhone or iPad");
    expect(deviceOf("Mozilla/5.0 (Linux; Android 16; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0 Mobile Safari/537.36")).toBe("Samsung Internet, Android");
    expect(deviceOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0")).toBe("Firefox, Windows");
    expect(deviceOf("curl/8")).toBeNull();
  });
});

describe("feedback", () => {
  it("reaches the operator with the school and role, and without the name", async () => {
    await send(teacher, { message: "  The button is hidden  " });
    const [f] = await waiting();
    expect(f).toMatchObject({ message: "The button is hidden", institution_name: school.institution.name, roles: ["teacher"], page: "/attendance", device: "Safari, iPhone or iPad", locale: "km" });
    expect(JSON.stringify(f)).not.toMatch(/Quiet Teacher|quiet\.teacher/);
    expect(f).not.toHaveProperty("user_id");
  });

  it("is saved once when the answer to the first try got lost", async () => {
    await send(teacher, { requestKey: "the-same-request" });
    await send(teacher, { requestKey: "the-same-request" });
    expect(await systemQuery("select 1 from feedback where request_key='the-same-request'")).toHaveLength(1);
  });

  it("needs a kind and a message", async () => {
    const e = await expectCode(send(teacher, { kind: undefined, message: " " }), "validation");
    expect((e as { fields: object }).fields).toEqual({ kind: "feedback.error.kind", message: "feedback.error.message" });
  });

  it("can't be read by the school, not even by its owner or by workspace code", async () => {
    await send(teacher);
    expect(await myFeedback(school)).toEqual([]);
    await expect(ctxTx(school, (tx) => tx.query("select message from feedback"))).rejects.toThrow(/permission denied/);
    expect(await systemQuery("select 1 from audit_events where institution_id=$1 and action like 'feedback%'", [school.institution.id])).toEqual([]);
    for (const u of [owner, null]) {
      await expectCode(operatorFeedback(u, { filter: "all" }), "forbidden");
      await expectCode(countOpenFeedback(u), "forbidden");
      await expectCode(answerFeedback(u, { id: (await waiting())[0].id, reply: "x" }), "forbidden");
      await expectCode(closeFeedback(u, (await waiting())[0].id), "forbidden");
    }
  });

  it("works when the trial is over and the workspace is read-only", async () => {
    await systemQuery("alter table subscription_periods disable trigger keep_issued");
    await systemQuery("update subscription_periods set starts_on=starts_on - 100, ends_on=ends_on - 100 where institution_id=$1", [other.institution.id]);
    await systemQuery("alter table subscription_periods enable trigger keep_issued");
    const late = await ctxFor(owner, "feedback-b");
    expect(late.plan.state).toBe("read_only");
    await send(late, { kind: "idea" });
    expect(await myFeedback(late)).toHaveLength(1);
  });

  it("comes back as an answer with a notice, in the right workspace", async () => {
    await send(teacher, { message: "Please answer me" });
    const f = (await waiting()).find((x) => x.message === "Please answer me")!;
    const before = [await unreadCount(teacher), await countOpenFeedback(operator)];
    await expectCode(answerFeedback(operator, { id: f.id, reply: "  " }), "validation");
    await answerFeedback(operator, { id: f.id, reply: "It is fixed." });
    expect([await unreadCount(teacher), await countOpenFeedback(operator)]).toEqual([before[0] + 1, before[1] - 1]);
    const [notice] = await listInbox(teacher, "km");
    expect(notice).toMatchObject({ kind: "notice", author: null, link_path: "/feedback", title: "TamDan បានឆ្លើយមតិយោបល់របស់អ្នក" });
    expect((await myFeedback(teacher)).find((x) => x.id === f.id)).toMatchObject({ status: "answered", reply: "It is fixed." });
    await expectCode(answerFeedback(operator, { id: f.id, reply: "Twice" }), "conflict");
    await expectCode(closeFeedback(operator, f.id), "conflict");
  });

  it("is in the person's own copy, and is deleted a year after it was dealt with", async () => {
    await send(teacher, { message: "An old one" });
    await closeFeedback(operator, (await waiting()).find((x) => x.message === "An old one")!.id);
    const copy = JSON.stringify(await copyOfAccount(teacher.user.id));
    expect(copy).toContain("An old one");
    await tidyFeedback();
    expect((await myFeedback(teacher)).some((x) => x.message === "An old one")).toBe(true);
    await systemQuery("update feedback set decided_at=now() - interval '366 days' where message='An old one'");
    await tidyFeedback();
    expect((await myFeedback(teacher)).some((x) => x.message === "An old one")).toBe(false);
  });

  it("stops somebody who sends too many", async () => {
    const u = await makeUser("Busy Owner");
    await makeInstitution(u, "feedback-busy");
    const ctx = await ctxFor(u, "feedback-busy");
    for (let i = 0; i < 10; i++) await send(ctx);
    await expectCode(send(ctx), "rate_limited");
  });
});
