"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { createInvitation, revokeInvitation, resendInvitation } from "@/server/services/invitations";
import { grantRole, revokeGrant, endMembership } from "@/server/services/members";
import { transferOwnership, updateInstitutionSettings } from "@/server/services/institutions";
import { setAutoNotices } from "@/server/services/auto-notices";
import { setTwoStepRule } from "@/server/services/two-step";
import { addCampus, renameCampus } from "@/server/services/campuses";
import { LABEL_KEYS, LIST_KEYS, MODULES } from "@/lib/templates";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");

export async function inviteAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(slugOf(fd));
    const o = formObject(fd);
    return createInvitation(ctx, { email: o.email, role: o.role, campusId: o.campusId || null, personId: o.personId || null });
  });
}

export async function revokeInviteAction(fd: FormData) {
  return run(async () => revokeInvitation(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}

export async function resendInviteAction(fd: FormData) {
  return run(async () => resendInvitation(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}

export async function grantRoleAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return grantRole(await actionWorkspace(slugOf(fd)), { membershipId: o.membershipId, role: o.role, campusId: o.campusId || null });
  });
}

export async function revokeGrantAction(fd: FormData) {
  return run(async () => revokeGrant(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}

export async function endMembershipAction(fd: FormData) {
  return run(async () => endMembership(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}

export async function transferOwnershipAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return transferOwnership(await actionWorkspace(slugOf(fd)), o.successor, o.keepMine === "on");
  });
}

export async function twoStepRuleAction(fd: FormData) {
  return run(async () => setTwoStepRule(await actionWorkspace(slugOf(fd)), fd.get("required") === "1"));
}

export async function autoNoticesAction(fd: FormData) {
  return run(async () => setAutoNotices(await actionWorkspace(slugOf(fd)), fd.getAll("kinds").map(String)));
}

export async function updateSettingsAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(slugOf(fd));
    const input: Record<string, unknown> = {};
    for (const k of ["name", "timezone", "language", "country", "currency"] as const) if (o[k] !== undefined) input[k] = o[k];
    if (o.accentColor !== undefined) input.accentColor = o.accentColor || null;
    if (o.logoUrl !== undefined) input.logoUrl = o.logoUrl || null;
    if (fd.has("labels.present")) {
      input.labels = Object.fromEntries([...LABEL_KEYS, ...LIST_KEYS].map((k) => [k, (o[`label.${k}`] ?? "").trim()]));
    }
    if (fd.has("modules.present")) {
      input.modules = Object.fromEntries(MODULES.map((m) => [m, o[`module.${m}`] === "on"]));
    }
    if (fd.has("workingDays.present")) {
      input.workingDays = fd.getAll("workingDays").map(Number);
    }
    return updateInstitutionSettings(ctx, input);
  });
}

export async function addCampusAction(fd: FormData) {
  return run(async () => addCampus(await actionWorkspace(slugOf(fd)), String(fd.get("name") ?? "")));
}

export async function renameCampusAction(fd: FormData) {
  return run(async () => renameCampus(await actionWorkspace(slugOf(fd)), String(fd.get("id")), String(fd.get("name") ?? "")));
}
