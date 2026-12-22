"use server";
import { randomUUID } from "node:crypto";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { assertCan, assertModule } from "@/server/access/context";
import { findServicePeople } from "@/server/services/service-people";
import {
  archiveTemplate,
  issueCertificates,
  previewIssue,
  previewReissue,
  reissueCertificate,
  revokeCertificate,
  saveTemplate,
} from "@/server/services/certificates";

export async function saveTemplateAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return saveTemplate(await actionWorkspace(o.slug), o);
  });
}

export async function archiveTemplateAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    await archiveTemplate(await actionWorkspace(o.slug), o.templateId, o.archived === "1");
  });
}

export async function findRecipientAction(slug: string, q: string) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    assertModule(ctx, "certificates");
    assertCan(ctx, "certificates.manage");
    return findServicePeople(ctx, "certificates.manage", String(q), ["learner", "employee"]);
  });
}

const targetOf = (o: Record<string, string>) => ({
  templateId: o.templateId,
  target: o.target,
  // Only the choice that belongs to the target; the others may still hold an earlier selection.
  personId: o.target === "person" ? o.personId : null,
  sectionId: o.target === "section" ? o.sectionId : null,
  eventId: o.eventId,
  programId: o.programId,
});
export type IssueTarget = ReturnType<typeof targetOf>;

/** The list and wording, with a new request key: one key per preview, so issuing it twice is safe. */
export async function previewIssueAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const target = targetOf(o);
    return { target, preview: await previewIssue(await actionWorkspace(o.slug), target), requestKey: randomUUID() };
  });
}

export async function issueAction(slug: string, input: IssueTarget & { personIds: string[]; fingerprint: string; requestKey: string }) {
  return run(async () => issueCertificates(await actionWorkspace(slug), input));
}

export async function revokeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return revokeCertificate(await actionWorkspace(o.slug), o);
  });
}

export async function previewReissueAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return { programId: o.programId ?? "", preview: await previewReissue(await actionWorkspace(o.slug), o), requestKey: randomUUID() };
  });
}

export async function reissueAction(slug: string, input: { certificateId: string; programId: string; fingerprint: string; requestKey: string }) {
  return run(async () => reissueCertificate(await actionWorkspace(slug), input));
}
