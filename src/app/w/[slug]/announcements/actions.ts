"use server";
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { previewAudience, publishAnnouncement } from "@/server/services/announcements";

export interface AudienceInput {
  campusIds: string[];
  sectionIds: string[];
  roles: string[];
}

/** Live recipient count for the compose form. The server resolves and scope-checks the audience. */
export async function previewAudienceAction(slug: string, audience: AudienceInput) {
  return run(async () => previewAudience(await actionWorkspace(slug), audience));
}

/** Publish once: the same publishKey on a retry returns the original announcement. */
export async function publishAnnouncementAction(slug: string, input: { title: string; body: string; audience: AudienceInput; publishKey: string }) {
  return run(async () => publishAnnouncement(await actionWorkspace(slug), input));
}
