"use server";
// Student server actions. Every service re-checks permission and scope; ids from the client are
// never trusted for authorisation.
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import {
  addGuardianLink,
  createStudent,
  endEnrollment,
  enroll,
  enrollInProgram,
  revokeGuardianLink,
  setGuardianVisibility,
  setStudentAuthorization,
  setStudentStatus,
  transferEnrollment,
  updateStudent,
} from "@/server/services/students";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const checked = (fd: FormData, k: string) => fd.get(k) === "on" || fd.get(k) === "true";

function studentInput(fd: FormData) {
  const o = formObject(fd);
  return {
    studentNumber: o.studentNumber ?? "",
    displayName: o.displayName ?? "",
    localName: o.localName ?? "",
    latinName: o.latinName ?? "",
    email: o.email ?? "",
    phone: o.phone ?? "",
    birthDate: o.birthDate ?? "",
    campusId: o.campusId ?? "",
    enrollmentDate: o.enrollmentDate ?? "",
    emergencyContactName: o.emergencyContactName ?? "",
    emergencyContactPhone: o.emergencyContactPhone ?? "",
  };
}

export async function createStudentAction(fd: FormData) {
  return run(async () => createStudent(await actionWorkspace(slugOf(fd)), studentInput(fd)));
}

export async function updateStudentAction(fd: FormData) {
  return run(async () => {
    const personId = str(fd, "personId");
    await updateStudent(await actionWorkspace(slugOf(fd)), personId, studentInput(fd));
    return { personId };
  });
}

export async function setStudentStatusAction(fd: FormData) {
  return run(async () =>
    setStudentStatus(await actionWorkspace(slugOf(fd)), str(fd, "personId"), {
      status: str(fd, "status"),
      effectiveDate: str(fd, "effectiveDate"),
      reason: str(fd, "reason"),
    }),
  );
}

export async function enrollAction(fd: FormData) {
  return run(async () =>
    enroll(await actionWorkspace(slugOf(fd)), { personId: str(fd, "personId"), sectionId: str(fd, "sectionId"), startDate: str(fd, "startDate") }),
  );
}

export async function transferAction(fd: FormData) {
  return run(async () =>
    transferEnrollment(await actionWorkspace(slugOf(fd)), {
      enrollmentId: str(fd, "enrollmentId"),
      toSectionId: str(fd, "toSectionId"),
      effectiveDate: str(fd, "effectiveDate"),
      reason: str(fd, "reason"),
    }),
  );
}

export async function endEnrollmentAction(fd: FormData) {
  return run(async () =>
    endEnrollment(await actionWorkspace(slugOf(fd)), { enrollmentId: str(fd, "enrollmentId"), endDate: str(fd, "endDate"), reason: str(fd, "reason") }),
  );
}

export async function enrollProgramAction(fd: FormData) {
  return run(async () =>
    enrollInProgram(await actionWorkspace(slugOf(fd)), { personId: str(fd, "personId"), programId: str(fd, "programId"), startDate: str(fd, "startDate") }),
  );
}

export async function addGuardianAction(fd: FormData) {
  return run(async () =>
    addGuardianLink(await actionWorkspace(slugOf(fd)), {
      studentPersonId: str(fd, "studentPersonId"),
      guardianPersonId: str(fd, "guardianPersonId"),
      name: str(fd, "name"),
      email: str(fd, "email"),
      phone: str(fd, "phone"),
      relationship: str(fd, "relationship") || "guardian",
      // Unchecked boxes are absent from the form: they mean "not allowed".
      canViewAttendance: checked(fd, "canViewAttendance"),
      canViewSchedule: checked(fd, "canViewSchedule"),
      canViewAnnouncements: checked(fd, "canViewAnnouncements"),
      canViewResults: checked(fd, "canViewResults"),
      canViewFees: checked(fd, "canViewFees"),
      studentAuthorized: checked(fd, "studentAuthorized"),
      expiresAt: str(fd, "expiresAt"),
    }),
  );
}

export async function setGuardianVisibilityAction(fd: FormData) {
  return run(async () => setGuardianVisibility(await actionWorkspace(slugOf(fd)), str(fd, "linkId"), str(fd, "field"), str(fd, "allowed") === "1"));
}

export async function revokeGuardianAction(fd: FormData) {
  return run(async () => revokeGuardianLink(await actionWorkspace(slugOf(fd)), str(fd, "linkId")));
}

export async function setAuthorizationAction(fd: FormData) {
  return run(async () => setStudentAuthorization(await actionWorkspace(slugOf(fd)), str(fd, "linkId"), str(fd, "authorized") === "1"));
}
