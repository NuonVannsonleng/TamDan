// Phase 2 acceptance: rules that cut across the learning modules (spec section 8). The two spec
// outcomes are proven in tests/gradebook.test.ts and tests/progression.test.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { freshDb } from "../helpers";
import { codeOf, demoCtx, personByNumber, sectionByName } from "./helpers";
import { seedDemo } from "@/server/dev/seed";
import { systemQuery, tenantTx } from "@/server/db";
import { loadWorkspaceCtx } from "@/server/access/context";
import { getUser } from "@/server/services/accounts";
import { MODULES, type ModuleKey } from "@/lib/templates";
import { todayInTz } from "@/lib/dates";
import * as gradebook from "@/server/services/gradebook";
import * as grading from "@/server/services/grading";
import * as submissions from "@/server/services/submissions";
import * as progression from "@/server/services/progression";
import * as registration from "@/server/services/registration";
import * as competencies from "@/server/services/competencies";
import * as admissions from "@/server/services/admissions";

// Registration windows compare with the real clock, so this suite seeds for the current date.
const NOW = todayInTz("Asia/Phnom_Penh");
const ctxOf = (who: string, slug: string) => demoCtx(who, slug, NOW);

describe("acceptance · phase 2", () => {
  beforeAll(async () => {
    await freshDb();
    await seedDemo({ today: NOW });
  });

  it("every table that stores institution data is protected by row-level security", async () => {
    const rows = await systemQuery<{ table_name: string; rls: boolean; policies: number }>(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
         from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         join pg_attribute a on a.attrelid = c.oid and a.attname = 'institution_id' and not a.attisdropped
        where c.relkind = 'r' order by c.relname`,
    );
    expect(rows.length).toBeGreaterThan(45);
    expect(rows.filter((r) => !r.rls || r.policies === 0).map((r) => r.table_name)).toEqual([]);
  });

  it("a workspace connection reads no phase 2 rows of another institution, even without a filter", async () => {
    const [sunrise] = await systemQuery<{ id: string }>("select id from institutions where slug='sunrise-demo'");
    const [mekong] = await systemQuery<{ id: string }>("select id from institutions where slug='mekong-demo'");
    for (const table of ["assessments", "assessment_results", "submissions", "submission_files", "course_results", "report_cards", "registration_windows", "applications", "admission_cycles", "competencies"]) {
      const seen = async (inst: string) => (await tenantTx({ institutionId: inst, userId: null }, (tx) => tx.query<{ institution_id: string }>(`select distinct institution_id from ${table}`))).rows.map((r) => r.institution_id);
      expect((await seen(sunrise.id)).filter((x) => x !== sunrise.id), table).toEqual([]);
      expect((await seen(mekong.id)).filter((x) => x !== mekong.id), table).toEqual([]);
    }
  });

  it("each phase 2 module can be switched off alone, and then refuses even the owner", async () => {
    const owner = (await demoCtx("sunrise.owner", "sunrise-demo", NOW)).user.id;
    const user = (await getUser(owner))!;
    const all = Object.fromEntries(MODULES.map((m) => [m, true])) as Record<ModuleKey, boolean>;
    const set = async (mods: Record<string, boolean>) => {
      await systemQuery("update institutions set modules=$1 where slug='sunrise-demo'", [JSON.stringify(mods)]);
      return (await loadWorkspaceCtx(user, "sunrise-demo", { today: NOW }))!;
    };
    const [before] = await systemQuery<{ modules: Record<string, boolean> }>("select modules from institutions where slug='sunrise-demo'");
    const probes: Record<string, (c: Awaited<ReturnType<typeof set>>) => Promise<unknown>> = {
      gradebook: (c) => gradebook.gradebookSections(c),
      assignments: (c) => submissions.teacherAssignments(c),
      progression: (c) => progression.listProgressionSections(c),
      registration: (c) => registration.listWindows(c),
      competencies: (c) => competencies.competencySections(c),
      admissions: (c) => admissions.listCycles(c),
    };
    for (const [m, probe] of Object.entries(probes)) {
      expect(await codeOf(probe(await set(all))), `${m} on`).toBe("ok");
      const off = await set({ ...all, [m]: false });
      expect(await codeOf(probe(off)), `${m} off`).toBe("forbidden");
      // Only modules that depend on it go off with it.
      for (const [other, p] of Object.entries(probes)) {
        const needs = m === "gradebook" && (other === "assignments" || other === "progression");
        if (other !== m) expect(await codeOf(p(off)), `${m} off → ${other}`).toBe(needs ? "forbidden" : "ok");
      }
    }
    await set(before.modules);
  });

  it("roles without phase 2 duties are refused", async () => {
    const hr = await ctxOf("sunrise.hr", "sunrise-demo");
    const guardian = await ctxOf("sunrise.guardian", "sunrise-demo");
    const teacher = await ctxOf("dara", "sunrise-demo");
    for (const c of [hr, guardian]) {
      expect(await codeOf(gradebook.gradebookSections(c))).toBe("forbidden");
      expect(await codeOf(progression.listProgressionSections(c))).toBe("forbidden");
      expect(await codeOf(admissions.listCycles(c))).toBe("forbidden");
    }
    expect(await codeOf(gradebook.reviewQueue(teacher))).toBe("forbidden");
    expect(await codeOf(grading.createScheme(teacher, {}))).toBe("forbidden");
    expect(await codeOf(progression.listPromotionRuns(teacher))).toBe("forbidden");
    expect(await codeOf(admissions.listCycles(teacher))).toBe("forbidden");
  });

  it("a published and finalized result unlocks a course that requires it", async () => {
    const lecturer = await ctxOf("mekong.lecturer1", "mekong-demo");
    const registrar = await ctxOf("mekong.registrar", "mekong-demo");
    const student = await ctxOf("mekong.student", "mekong-demo");
    const eng101 = await sectionByName("mekong-demo", "ENG101 Section A");
    const eng201 = await sectionByName("mekong-demo", "ENG201 Section A");
    const codes = async () => (await registration.checkAdd(student, { sectionId: eng201 })).reasons.map((r) => r.code);
    expect(await codes()).toEqual(["prerequisite"]);

    const { id } = await gradebook.createAssessment(lecturer, { sectionId: eng101, title: "Final", maxScore: 100, weight: 1 });
    const view = await gradebook.getAssessment(lecturer, id);
    await gradebook.submitForReview(lecturer, { assessmentId: id, baseVersion: view.assessment.version, results: view.rows.map((r) => ({ personId: r.person_id, score: 80 })) });
    await gradebook.approveResults(registrar, { assessmentId: id });
    // Approved but unpublished results do not count, and cannot be finalized.
    expect((await progression.previewFinalize(registrar, eng101)).toWrite).toBe(0);
    await gradebook.publishResults(registrar, { assessmentId: id });
    expect(await codes()).toEqual(["prerequisite"]);
    await progression.finalizeSection(registrar, { sectionId: eng101 });
    expect(await codes()).toEqual([]);

    const added = await registration.addSection(student, { sectionId: eng201, requestKey: "phase2-chain-1" });
    expect(added.enrollmentId).toBeTruthy();
    const transcript = await progression.getTranscript(student, await personByNumber("mekong-demo", "S-001"));
    expect(transcript.periods.flatMap((p) => p.results.map((r) => r.title))).toContain("ENG101 English 101");
  });
});
