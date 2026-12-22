"use server";
import { run } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { saveStaffSheet, type StaffSheetInput } from "@/server/services/staff-attendance";

export async function saveStaffSheetAction(slug: string, input: StaffSheetInput) {
  return run(async () => saveStaffSheet(await actionWorkspace(slug), input));
}
