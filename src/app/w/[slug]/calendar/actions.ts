"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { addHoliday, closePeriod, createCourse, createPeriod, createProgram, createRoom, removeHoliday } from "@/server/services/academics";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");

export async function createPeriodAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return createPeriod(await actionWorkspace(slugOf(fd)), {
      ...o,
      parentId: o.parentId || null,
      termCount: o.split === "on" ? o.termCount : 0,
    });
  });
}

export async function closePeriodAction(fd: FormData) {
  return run(async () => closePeriod(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}

export async function createProgramAction(fd: FormData) {
  return run(async () => createProgram(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function createCourseAction(fd: FormData) {
  return run(async () => createCourse(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function createRoomAction(fd: FormData) {
  return run(async () => createRoom(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function addHolidayAction(fd: FormData) {
  return run(async () => addHoliday(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function removeHolidayAction(fd: FormData) {
  return run(async () => removeHoliday(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}
