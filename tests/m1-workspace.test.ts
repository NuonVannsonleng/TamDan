import { describe, it, expect, beforeAll } from "vitest";
import { freshDb, makeUser, ctxFor, tryCtx, makeInstitution, latestLinkTo, tokenOf, expectCode } from "./helpers";
import { createInvitation, acceptInvitation, revokeInvitation, resendInvitation, previewInvitation } from "@/server/services/invitations";
import { createInstitution, listMyWorkspaces, listSuspendedWorkspaces, transferOwnership, markSetupStep, unfinishedSetups, setupChecklist } from "@/server/services/institutions";
import { listMembers, revokeGrant, grantRole, listAudit } from "@/server/services/members";
import { signIn, verifyEmail, signUp, requestPasswordReset, resetPassword, userForSessionToken } from "@/server/services/accounts";
import { systemQuery, tenantTx } from "@/server/db";
import { getUser } from "@/server/services/accounts";

describe("milestone 1 — workspace foundation", () => {
  beforeAll(freshDb);

  it("sign-up requires verification before creating an institution; verify link works once", async () => {
    await signUp({ displayName: "Dara", email: "dara@example.test", password: "long-password-1" }, "ip-a");
    const u = (await systemQuery<{ id: string }>("select id from users where email='dara@example.test'"))[0];
    const user = (await getUser(u.id))!;
    await expectCode(makeInstitution(user, "dara-school"), "unverified");
    const token = tokenOf(await latestLinkTo("dara@example.test"));
    expect(await verifyEmail(token)).toBe(true);
    expect(await verifyEmail(token)).toBe(false);
    const s = await signIn({ email: "dara@example.test", password: "long-password-1" });
    expect((await userForSessionToken(s.token))?.email_verified_at).toBeTruthy();
    await expectCode(signIn({ email: "dara@example.test", password: "wrong-password" }), "unauthenticated");
  });

  it("password recovery revokes old sessions", async () => {
    const s = await signIn({ email: "dara@example.test", password: "long-password-1" });
    await requestPasswordReset("dara@example.test");
    await resetPassword(tokenOf(await latestLinkTo("dara@example.test")), "new-long-password-2");
    expect(await userForSessionToken(s.token)).toBeNull();
    await signIn({ email: "dara@example.test", password: "new-long-password-2" });
  });

  it("creating an institution is idempotent per creation key and creates a default campus + owner", async () => {
    const owner = await makeUser("Director Sok");
    const input = { name: "Sunrise School", type: "school", country: "Cambodia", language: "en", timezone: "Asia/Phnom_Penh", currency: "USD", slug: "sunrise", creationKey: "fixed-key-123" };
    const a = await createInstitution(owner, input);
    const b = await createInstitution(owner, input); // retry after a lost response
    expect(b.id).toBe(a.id);
    const ws = await listMyWorkspaces(owner.id);
    expect(ws).toHaveLength(1);
    expect(ws[0].is_owner).toBe(true);
    const ctx = await ctxFor(owner, "sunrise");
    expect(ctx.roles.has("owner")).toBe(true);
    const campuses = await tenantTx({ institutionId: a.id, userId: owner.id }, (tx) => tx.query("select * from campuses"));
    expect(campuses.rows).toHaveLength(1);
    // Same slug from another user → validation error, and a matching name gives no access.
    const other = await makeUser("Someone Else");
    await expectCode(createInstitution(other, { ...input, creationKey: "other-key-456" }), "validation");
    const otherInst = await createInstitution(other, { ...input, slug: "sunrise-2", creationKey: "other-key-789" });
    expect(otherInst.id).not.toBe(a.id);
    expect(await tryCtx(other, "sunrise")).toBeNull();
  });

  it("a paused institution can't be opened, and its members are told why", async () => {
    const owner = await makeUser("Paused Owner");
    const inst = await makeInstitution(owner, "paused-school");
    await systemQuery("update institutions set status='suspended' where id=$1", [inst.id]);
    expect(await tryCtx(owner, "paused-school")).toBeNull();
    expect(await listMyWorkspaces(owner.id)).toEqual([]);
    expect((await listSuspendedWorkspaces(owner.id)).map((w) => w.id)).toEqual([inst.id]);
    expect(await listSuspendedWorkspaces((await makeUser("Stranger")).id)).toEqual([]);
  });

  it("setup progress survives reload and resume does not duplicate", async () => {
    const owner = (await systemQuery<{ id: string }>("select id from users where display_name='Director Sok'"))[0];
    const user = (await getUser(owner.id))!;
    const ctx = await ctxFor(user, "sunrise");
    await markSetupStep(ctx, "structure");
    const ctx2 = await ctxFor(user, "sunrise"); // simulated reload
    expect((ctx2.institution.setup as Record<string, boolean>).structure).toBe(true);
    const check = await setupChecklist(ctx2);
    expect(check.structure).toBe(true);
    expect(check.classes).toBe(false);
    expect((await unfinishedSetups(user.id)).map((s) => s.slug)).toEqual(["sunrise"]);
  });

  it("first demo: invite a teacher, accept, open the correct workspace, no access to a second institution", async () => {
    const director = await makeUser("Director Chan");
    await makeInstitution(director, "school-a");
    const dctx = await ctxFor(director, "school-a");
    const teacher = await makeUser("Teacher Mey", "mey@example.test");
    const { link } = await createInvitation(dctx, { email: "mey@example.test", role: "teacher" });
    expect((await previewInvitation(tokenOf(link))).state).toBe("pending");
    const res = await acceptInvitation(teacher, tokenOf(link));
    expect(res.slug).toBe("school-a");
    const tctx = await ctxFor(teacher, "school-a");
    expect([...tctx.roles]).toEqual(["teacher"]);
    expect(tctx.perms.has("students.view")).toBe(false);
    // Works once.
    await expectCode(acceptInvitation(teacher, tokenOf(link)), "conflict");
    // Second institution: no membership → no context, even with its direct address.
    const director2 = await makeUser("Director Two");
    await makeInstitution(director2, "school-b");
    expect(await tryCtx(teacher, "school-b")).toBeNull();
    expect((await listMyWorkspaces(teacher.id)).map((w) => w.slug)).toEqual(["school-a"]);
  });

  it("revoked, expired and wrong-account invitations fail; resend issues a working replacement", async () => {
    const dctx = await ctxFor((await getUser((await systemQuery<{ id: string }>("select id from users where display_name='Director Chan'"))[0].id))!, "school-a");
    const staff = await makeUser("Staff Rith", "rith@example.test");
    const intruder = await makeUser("Intruder", "intruder@example.test");
    const a = await createInvitation(dctx, { email: "rith@example.test", role: "staff" });
    await revokeInvitation(dctx, a.id);
    await expectCode(acceptInvitation(staff, tokenOf(a.link)), "forbidden");
    expect((await previewInvitation(tokenOf(a.link))).state).toBe("revoked");

    const b = await createInvitation(dctx, { email: "rith@example.test", role: "staff" });
    await expectCode(acceptInvitation(intruder, tokenOf(b.link)), "forbidden"); // bound to the intended account
    const c = await resendInvitation(dctx, b.id);
    await expectCode(acceptInvitation(staff, tokenOf(b.link)), "forbidden"); // replaced → revoked
    await acceptInvitation(staff, tokenOf(c.link));

    const d = await createInvitation(dctx, { email: "rith@example.test", role: "registrar" });
    await systemQuery("update invitations set expires_at = now() - interval '1 minute' where id=$1", [d.id]);
    await expectCode(acceptInvitation(staff, tokenOf(d.link)), "forbidden");
  });

  it("users cannot grant powers they do not hold", async () => {
    const owner = await makeUser("Owner Kim");
    await makeInstitution(owner, "school-c");
    const octx = await ctxFor(owner, "school-c");
    const reg = await makeUser("Registrar Lim", "lim@example.test");
    const inv = await createInvitation(octx, { email: "lim@example.test", role: "hr_officer" });
    await acceptInvitation(reg, tokenOf(inv.link));
    const hctx = await ctxFor(reg, "school-c");
    // HR officer holds no invitations.manage → cannot invite at all.
    await expectCode(createInvitation(hctx, { email: "x@example.test", role: "teacher" }), "forbidden");
    // Director can invite a teacher, but not an owner or an HR officer (HR powers not held).
    const dir = await makeUser("Dir Vy", "vy@example.test");
    await acceptInvitation(dir, tokenOf((await createInvitation(octx, { email: "vy@example.test", role: "director" })).link));
    const dctx = await ctxFor(dir, "school-c");
    await createInvitation(dctx, { email: "t@example.test", role: "teacher" });
    await expectCode(createInvitation(dctx, { email: "o@example.test", role: "owner" }), "forbidden");
    await expectCode(createInvitation(dctx, { email: "h@example.test", role: "hr_officer" }), "forbidden");
  });

  it("the last owner cannot remove themselves without transferring ownership", async () => {
    const owner = (await getUser((await systemQuery<{ id: string }>("select id from users where display_name='Owner Kim'"))[0].id))!;
    const octx = await ctxFor(owner, "school-c");
    const ownerGrant = octx.grants.find((g) => g.role === "owner")!;
    await expectCode(revokeGrant(octx, ownerGrant.id), "conflict");
    const members = await listMembers(octx);
    const vy = members.find((m) => m.email === "vy@example.test")!;
    await transferOwnership(octx, vy.membership_id, false);
    const vctx = await ctxFor((await getUser((await systemQuery<{ id: string }>("select id from users where email='vy@example.test'"))[0].id))!, "school-c");
    expect(vctx.roles.has("owner")).toBe(true);
    expect((await ctxFor(owner, "school-c")).roles.has("owner")).toBe(false);
    const log = await listAudit(vctx);
    expect(log.some((e) => e.action === "ownership.transferred")).toBe(true);
    expect(log.some((e) => e.action === "invitation.accepted")).toBe(true);
    void grantRole;
  });

  it("row-level security hides other institutions even if a query forgets a filter", async () => {
    const a = (await systemQuery<{ id: string }>("select id from institutions where slug='school-a'"))[0];
    const rows = await tenantTx({ institutionId: a.id, userId: null }, (tx) => tx.query<{ institution_id: string }>("select institution_id from people"));
    expect(rows.rows.length).toBeGreaterThan(0);
    expect(rows.rows.every((r) => r.institution_id === a.id)).toBe(true);
    const insts = await tenantTx({ institutionId: a.id, userId: null }, (tx) => tx.query("select id from institutions"));
    expect(insts.rows).toHaveLength(1);
  });
});
