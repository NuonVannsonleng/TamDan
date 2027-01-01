"use server";
import { run, formObject } from "@/server/action";
import { requestMeta } from "@/server/auth/session";
import { getLocale } from "@/server/i18n";
import { actionWorkspace } from "@/server/workspace";
import { sendFeedback } from "@/server/services/feedback";

export async function sendFeedbackAction(fd: FormData) {
  return run(async () => {
    const { slug, ...o } = formObject(fd);
    return sendFeedback(await actionWorkspace(slug), o, { userAgent: (await requestMeta()).userAgent, locale: await getLocale() });
  });
}
