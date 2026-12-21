"use server";
// Employee server actions. Services re-check permission and campus scope on every call.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { createDepartment, createEmployee, offboardEmployee, updateEmployee, updateHrRecord } from "@/server/services/employees";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

function employeeInput(fd: FormData) {
  const o = formObject(fd);
  return {
    employeeNumber: o.employeeNumber ?? "",
    displayName: o.displayName ?? "",
    localName: o.localName ?? "",
    latinName: o.latinName ?? "",
    email: o.email ?? "",
    phone: o.phone ?? "",
    jobTitle: o.jobTitle ?? "",
    isEducator: fd.get("isEducator") === "on",
    departmentId: o.departmentId ?? "",
    employmentType: o.employmentType || "full_time",
    startDate: o.startDate ?? "",
    supervisorPersonId: o.supervisorPersonId ?? "",
    campusIds: fd.getAll("campusIds").map(String).filter(Boolean),
  };
}

export async function createEmployeeAction(fd: FormData) {
  return run(async () => createEmployee(await actionWorkspace(slugOf(fd)), employeeInput(fd)));
}

export async function updateEmployeeAction(fd: FormData) {
  return run(async () => {
    const personId = str(fd, "personId");
    await updateEmployee(await actionWorkspace(slugOf(fd)), personId, employeeInput(fd));
    return { personId };
  });
}

export async function updateHrAction(fd: FormData) {
  return run(async () =>
    updateHrRecord(await actionWorkspace(slugOf(fd)), str(fd, "personId"), {
      contractReference: str(fd, "contractReference"),
      contractEnd: str(fd, "contractEnd"),
      privateNotes: str(fd, "privateNotes"),
    }),
  );
}

export async function createDepartmentAction(fd: FormData) {
  return run(async () => createDepartment(await actionWorkspace(slugOf(fd)), str(fd, "name")));
}

export async function offboardAction(fd: FormData) {
  return run(async () => {
    const personId = str(fd, "personId");
    await offboardEmployee(await actionWorkspace(slugOf(fd)), personId, { effectiveDate: str(fd, "effectiveDate"), reason: str(fd, "reason") });
    return { personId };
  });
}
