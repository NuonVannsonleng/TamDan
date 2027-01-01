"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import * as messaging from "@/server/services/messaging";
import { disconnectTelegram, pretendTelegram, startTelegramLink } from "@/server/services/telegram";

// Every action here changes the signed-in person's own choices and nobody else's.

export async function setChannelAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    const ctx = await actionWorkspace(o.slug);
    const on = o.on === "true";
    return o.channel === "message" ? messaging.setMyMessages(ctx, on) : messaging.setMyEmail(ctx, on);
  });
}

export async function requestCodeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return messaging.requestPhoneCode(await actionWorkspace(o.slug), { phone: o.phone ?? "" });
  });
}

export async function confirmCodeAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return messaging.confirmPhoneCode(await actionWorkspace(o.slug), { code: o.code ?? "" });
  });
}

/** The link is the person's own, so it goes only to the page that asked for it. */
export async function startTelegramAction(slug: string) {
  return run(async () => startTelegramLink(await actionWorkspace(String(slug))));
}

export async function pretendTelegramAction(fd: FormData) {
  return run(async () => pretendTelegram(await actionWorkspace(formObject(fd).slug)));
}

export async function disconnectTelegramAction(fd: FormData) {
  return run(async () => disconnectTelegram(await actionWorkspace(formObject(fd).slug)));
}

export async function forgetPhoneAction(fd: FormData) {
  return run(async () => messaging.forgetMyPhone(await actionWorkspace(formObject(fd).slug)));
}
