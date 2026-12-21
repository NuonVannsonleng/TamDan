// Spec 9 · Recovery: a lost response after submission and a conflicting edit from a second device.
// Retrying must keep exactly one register and surface conflicts without silent overwrites.
import { describe, it, expect, beforeAll } from "vitest";
import { systemQuery } from "@/server/db";
import { getRegister, submitRegister, saveDraft, registerState } from "@/server/services/attendance";
import { seeded, demoCtx, sessionOf, TODAY } from "./helpers";
import type { AppError } from "@/server/errors";

async function fail(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    return e as AppError;
  }
  throw new Error("expected the call to fail");
}

describe("acceptance · recovery", () => {
  beforeAll(seeded);

  it("lost response after submission: check, then retry with the same key keeps one register", async () => {
    const t = await demoCtx("mekong.lecturer1", "mekong-demo");
    const s = await sessionOf(t, "MATH101 Section A");
    const reg = await getRegister(t, s.id);
    const marks = reg.entries.map((e) => ({ personId: e.person_id, status: "present" }));
    const first = await submitRegister(t, { sessionId: s.id, baseVersion: 0, submitKey: "math-submit-lost-1", marks });
    // The client never saw `first`. It asks whether the server saved the register…
    const st = await registerState(t, s.id);
    expect([st.status, st.submit_key]).toEqual(["submitted", "math-submit-lost-1"]);
    // …and a blind retry is also safe.
    const retry = await submitRegister(t, { sessionId: s.id, baseVersion: 0, submitKey: "math-submit-lost-1", marks });
    expect(retry.replay).toBe(true);
    expect(retry.version).toBe(first.version);
    const counts = await systemQuery<{ regs: number; entries: number }>(
      "select (select count(*)::int from attendance_registers where session_id=$1) as regs, (select count(*)::int from attendance_entries ae join attendance_registers ar on ar.id=ae.register_id where ar.session_id=$1) as entries",
      [s.id],
    );
    expect(counts[0]).toEqual({ regs: 1, entries: 4 });
    // A *different* submission afterwards is a conflict, not an overwrite.
    const other = await fail(submitRegister(t, { sessionId: s.id, baseVersion: first.version, submitKey: "math-submit-other", marks: marks.map((m) => ({ ...m, status: "absent" })) }));
    expect([other.code, other.messageKey]).toEqual(["conflict", "attendance.error.alreadySubmitted"]);
    expect((await getRegister(t, s.id)).entries.every((e) => e.status === "present")).toBe(true);
  });

  it("a conflicting edit from a second device is surfaced with the server's marks, never silently overwritten", async () => {
    const phone = await demoCtx("mekong.lecturer2", "mekong-demo");
    const laptop = await demoCtx("mekong.lecturer2", "mekong-demo");
    const s = await sessionOf(phone, "ENG101 Section B");
    const loaded = await getRegister(phone, s.id); // both devices open the empty register (version 0)
    const ids = loaded.entries.map((e) => e.person_id);
    // Laptop saves first.
    const saved = await saveDraft(laptop, { sessionId: s.id, baseVersion: 0, marks: ids.map((p, i) => ({ personId: p, status: i === 0 ? "absent" : "present" })) });
    expect(saved.version).toBe(1);
    // Phone, still on version 0, tries to save and to submit.
    const c1 = await fail(saveDraft(phone, { sessionId: s.id, baseVersion: 0, marks: ids.map((p) => ({ personId: p, status: "late" })) }));
    expect([c1.code, c1.messageKey]).toEqual(["conflict", "attendance.error.concurrentEdit"]);
    const server = (c1.data as { server: { version: number; entries: { personId: string; status: string }[] } }).server;
    expect(server.version).toBe(1);
    expect(server.entries.find((e) => e.personId === ids[0])?.status).toBe("absent");
    const c2 = await fail(submitRegister(phone, { sessionId: s.id, baseVersion: 0, submitKey: "engb-phone-1", marks: ids.map((p) => ({ personId: p, status: "late" })) }));
    expect(c2.code).toBe("conflict");
    // Nothing was overwritten.
    const now = await getRegister(phone, s.id);
    expect(now.register?.status).toBe("draft");
    expect(now.entries.find((e) => e.person_id === ids[0])?.status).toBe("absent");
    expect(now.entries.filter((e) => e.status === "late")).toHaveLength(0);
    // After reviewing, the teacher submits on the current version.
    const ok = await submitRegister(phone, { sessionId: s.id, baseVersion: 1, submitKey: "engb-phone-2", marks: ids.map((p, i) => ({ personId: p, status: i === 0 ? "absent" : "present" })) });
    expect(ok.replay).toBe(false);
    expect((await systemQuery<{ n: number }>("select count(*)::int as n from attendance_registers where session_id=$1", [s.id]))[0].n).toBe(1);
    void TODAY;
  });
});
