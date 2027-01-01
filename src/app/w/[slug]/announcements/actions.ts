"use server";
import { run } from "@/server/action";
import { noticesSoon } from "@/server/deliver";
import { actionWorkspace } from "@/server/workspace";
import { previewAudience, publishAnnouncement } from "@/server/services/announcements";
import { MAX_PHOTOS } from "@/server/services/feed";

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
export async function publishAnnouncementAction(slug: string, input: { title: string; body: string; audience: AudienceInput; publishKey: string }, files: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(slug);
    const alts = files.getAll("alt").map(String);
    const photos = files.getAll("photo").filter((f) => f instanceof File);
    // One more than allowed is enough to be refused; nothing else is read into memory.
    const read = await Promise.all(photos.slice(0, MAX_PHOTOS + 1).map(async (f, i) => ({ data: new Uint8Array(await f.arrayBuffer()), alt: alts[i] })));
    const r = await publishAnnouncement(ctx, input, read);
    noticesSoon(ctx);
    return r;
  });
}
