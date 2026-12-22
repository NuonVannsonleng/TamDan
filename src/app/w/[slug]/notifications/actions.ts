"use server";
import { formObject, run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import * as messaging from "@/server/services/messaging";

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

export async function forgetPhoneAction(fd: FormData) {
  return run(async () => messaging.forgetMyPhone(await actionWorkspace(formObject(fd).slug)));
}
