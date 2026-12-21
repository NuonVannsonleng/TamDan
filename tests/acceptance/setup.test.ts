// Spec 9 · Setup: resume halfway, revoked invitation fails, last owner cannot remove themselves.
import { describe, it, expect, beforeAll } from "vitest";
import { makeUser, ctxFor, tryCtx, tokenOf } from "../helpers";
import { createInstitution, listMyWorkspaces, markSetupStep, setupChecklist, unfinishedSetups, transferOwnership } from "@/server/services/institutions";
import { createPeriod } from "@/server/services/academics";
import { createInvitation, acceptInvitation, revokeInvitation, previewInvitation } from "@/server/services/invitations";
import { revokeGrant, endMembership, listMembers, listAudit } from "@/server/services/members";
import { seeded, demoCtx, codeOf, TODAY } from "./helpers";

describe("acceptance · setup", () => {
  beforeAll(seeded);

  it("a new owner can leave setup halfway and resume without a duplicate institution", async () => {
    const owner = await makeUser("Halfway Owner");
    const input = { name: "Halfway School", type: "school", country: "Cambodia", language: "km", timezone: "Asia/Phnom_Penh", currency: "USD", slug: "halfway-school", creationKey: "wizard-key-halfway-1" };
    const a = await createInstitution(owner, input);
    const ctx = await ctxFor(owner, "halfway-school", TODAY);
    await markSetupStep(ctx, "structure");
    await createPeriod(ctx, { name: "2026–2027", kind: "year", startDate: "2026-09-01", endDate: "2027-07-31", termCount: 3 });
    // Leaves. Comes back later (new request, new context).
    expect((await unfinishedSetups(owner.id)).map((s) => s.slug)).toEqual(["halfway-school"]);
    const again = await ctxFor(owner, "halfway-school", TODAY);
    const check = await setupChecklist(again);
    expect([check.details, check.structure, check.calendar, check.classes, check.people]).toEqual([true, true, true, false, false]);
    // Re-submitting step 1 (double click / retry) resumes the same institution.
    expect((await createInstitution(owner, input)).id).toBe(a.id);
    expect(await listMyWorkspaces(owner.id)).toHaveLength(1);
  });

  it("a revoked invitation fails and grants nothing", async () => {
    const o = await demoCtx("sunrise.owner", "sunrise-demo");
    const invitee = await makeUser("Revoked Invitee", "revoked.invitee@example.test");
    const inv = await createInvitation(o, { email: invitee.email, role: "teacher" });
    await revokeInvitation(o, inv.id);
    expect((await previewInvitation(tokenOf(inv.link))).state).toBe("revoked");
    expect(await codeOf(acceptInvitation(invitee, tokenOf(inv.link)))).toBe("forbidden");
    expect(await tryCtx(invitee, "sunrise-demo")).toBeNull();
  });

  it("the last owner cannot remove themselves without transferring ownership", async () => {
    const o = await demoCtx("sunrise.owner", "sunrise-demo");
    const ownerGrant = o.grants.find((g) => g.role === "owner")!;
    expect(await codeOf(revokeGrant(o, ownerGrant.id))).toBe("conflict");
    expect(await codeOf(endMembership(o, o.membershipId))).toBe("conflict");
    expect((await demoCtx("sunrise.owner", "sunrise-demo")).roles.has("owner")).toBe(true);
    // Transfer to the verified director, then the former owner may step down.
    const director = (await listMembers(o)).find((m) => m.email === "sunrise.director@demo.tamdan.test")!;
    await transferOwnership(o, director.membership_id, false);
    const d = await demoCtx("sunrise.director", "sunrise-demo");
    expect(d.roles.has("owner")).toBe(true);
    expect((await demoCtx("sunrise.owner", "sunrise-demo")).roles.has("owner")).toBe(false);
    expect((await listAudit(d)).some((e) => e.action === "ownership.transferred")).toBe(true);
  });
});
