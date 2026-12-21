"use server";
import { run, formObject } from "@/server/action";
import { actionWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { can } from "@/server/access/context";
import {
  addOneOffSession,
  addWeeklyMeetings,
  archiveSection,
  assignTeacher,
  cancelSession,
  createSectionWithSchedule,
  endMeetingRule,
  endTeachingAssignment,
  restoreSession,
  updateSection,
} from "@/server/services/academics";
import { enroll, listStudents } from "@/server/services/students";
import { markSetupStep } from "@/server/services/institutions";

const slugOf = (fd: FormData) => String(fd.get("slug") ?? "");

/** New section (also used by setup step 4): section + optional course, weekly meetings and educator in one transaction. */
export async function createSectionAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(slugOf(fd));
    const o = formObject(fd);
    const setup = o.setup === "1";
    const r = await createSectionWithSchedule(ctx, {
      ...o,
      weekdays: fd.getAll("weekdays").map(Number),
      requireMeeting: setup,
      courseId: o.courseMode === "new" ? "" : o.courseId,
      newCourseName: o.courseMode === "new" ? o.newCourseName : "",
      programId: o.programMode === "new" ? "" : o.programId,
      newProgramName: o.programMode === "new" ? o.newProgramName : "",
    });
    if (setup && can(ctx, "institution.manage")) await markSetupStep(ctx, "classes");
    return r;
  });
}

export async function updateSectionAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return updateSection(await actionWorkspace(slugOf(fd)), o.sectionId, { name: o.name, capacity: o.capacity, roomId: o.roomId, endDate: o.endDate });
  });
}

export async function archiveSectionAction(fd: FormData) {
  return run(async () => archiveSection(await actionWorkspace(slugOf(fd)), String(fd.get("sectionId"))));
}

export async function assignTeacherAction(fd: FormData) {
  return run(async () => assignTeacher(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export async function endAssignmentAction(fd: FormData) {
  return run(async () => endTeachingAssignment(await actionWorkspace(slugOf(fd)), String(fd.get("id")), String(fd.get("endDate") ?? "") || undefined));
}

export async function addMeetingsAction(fd: FormData) {
  return run(async () => {
    const o = formObject(fd);
    return addWeeklyMeetings(await actionWorkspace(slugOf(fd)), { ...o, weekdays: fd.getAll("weekdays").map(Number) });
  });
}

export async function endRuleAction(fd: FormData) {
  return run(async () => endMeetingRule(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}

export async function cancelSessionAction(fd: FormData) {
  return run(async () => cancelSession(await actionWorkspace(slugOf(fd)), String(fd.get("id")), String(fd.get("reason") ?? "")));
}

export async function restoreSessionAction(fd: FormData) {
  return run(async () => restoreSession(await actionWorkspace(slugOf(fd)), String(fd.get("id"))));
}

export async function addOneOffAction(fd: FormData) {
  return run(async () => addOneOffSession(await actionWorkspace(slugOf(fd)), formObject(fd)));
}

export interface StudentPick {
  personId: string;
  number: string;
  name: string;
  localName: string | null;
  campus: string;
}

/** Search active students to enroll (POST, so names never appear in URLs). */
export async function searchStudentsAction(fd: FormData) {
  return run(async (): Promise<{ rows: StudentPick[]; total: number }> => {
    const ctx = await actionWorkspace(slugOf(fd));
    const r = await listStudents(ctx, { q: String(fd.get("q") ?? "").trim() || undefined, status: "active", pageSize: 30 });
    return {
      rows: r.rows.map((s) => ({ personId: s.person_id, number: s.student_number, name: s.display_name, localName: s.local_name, campus: s.campus_name })),
      total: r.total,
    };
  });
}

/**
 * Enroll several students from one start date. Each enrollment is its own transaction, so a full
 * section or a duplicate stops only that learner; retries are safe (duplicates are refused).
 */
export async function enrollStudentsAction(fd: FormData) {
  return run(async () => {
    const ctx = await actionWorkspace(slugOf(fd));
    const t = await getT();
    const sectionId = String(fd.get("sectionId") ?? "");
    const startDate = String(fd.get("startDate") ?? "");
    const ids = [...new Set(fd.getAll("personIds").map(String))];
    if (!ids.length) throw new AppError("validation", "academics.enroll.pickSomeone", { personIds: "academics.enroll.pickSomeone" });
    const done: string[] = [];
    const failed: { personId: string; message: string }[] = [];
    const warnings: string[] = [];
    for (const personId of ids) {
      try {
        const r = await enroll(ctx, { personId, sectionId, startDate });
        done.push(personId);
        warnings.push(...r.warnings);
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        if (e.code === "validation" && e.fields?.startDate) throw e; // same for everyone: show on the field
        failed.push({ personId, message: t(e.messageKey) });
      }
    }
    return { enrolled: done.length, failed, warnings: [...new Set(warnings)] };
  });
}
