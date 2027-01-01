// The guide of each role says what the screen says, in both languages, and only what the role may do.
import { describe, expect, it } from "vitest";
import { en, km } from "../messages";
import { GUIDES, guideFor, guideParts } from "@/lib/guides";
import { ROLES, ROLE_PERMISSIONS, type Permission, type Role } from "@/lib/permissions";

type Tree = { [k: string]: string | Tree };
const at = (tree: unknown, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Tree | undefined)?.[k], tree);
// Each message file has its own top keys, as the app merges them.
const find = (files: readonly unknown[], key: string) => files.map((f) => at(f, key)).find((v) => v !== undefined);
const refs = (s: string) => guideParts(s).flatMap((p) => (typeof p === "string" ? [] : [p.ref]));
const tasks = [...new Map(Object.values(GUIDES).flat().map((g) => [g.key, g])).values()];
const langs = { en, km };
// Names the institution chooses itself; the page fills them in from the menu.
const OWN = ["list.students", "list.classes"];

// What a role needs for a task. Tasks that are not here are for the person's own things.
const NEEDS: Record<string, Permission> = {
  setup: "institution.manage",
  invite: "invitations.manage",
  importStudents: "students.import",
  addStudent: "students.create",
  guardian: "guardians.manage",
  classes: "academics.manage",
  news: "announcements.publish",
  today: "dashboard.view",
  correct: "attendance.correct",
  review: "grades.review",
  cover: "cover.manage",
  attendance: "attendance.take",
  offline: "attendance.take",
  marks: "grades.enter",
  homework: "grades.enter",
  addEmployee: "employees.create",
  decideLeave: "leave.manage",
  staffSheet: "staffAttendance.manage",
  event: "events.manage",
  bed: "dormitory.manage",
  invoice: "fees.manage",
  payment: "payments.record",
  lend: "library.manage",
  takeBack: "library.manage",
};

describe("role guides", () => {
  it("every role has a short guide with its own tasks first", () => {
    for (const role of ROLES) {
      const g = GUIDES[role];
      expect(g.length, role).toBeGreaterThanOrEqual(5);
      expect(new Set(g.map((x) => x.key)).size, role).toBe(g.length);
    }
  });
  it("asks nobody to do something their role can't", () => {
    for (const role of ROLES)
      for (const g of GUIDES[role]) if (NEEDS[g.key]) expect(ROLE_PERMISSIONS[role as Role], `${role}: ${g.key}`).toContain(NEEDS[g.key]);
  });
  it.each(["en", "km"] as const)("has every text, and names only words that are on the screen (%s)", (l) => {
    for (const g of tasks) {
      const own = find(langs[l], `guide.tasks.${g.key}`) as Tree;
      expect(Object.keys(own ?? {}), g.key).toEqual(["title", ...Array.from({ length: g.steps }, (_, i) => `s${i + 1}`)]);
      for (const text of Object.values(own) as string[]) {
        for (const ref of refs(text)) {
          if (OWN.includes(ref)) continue;
          const shown = find(langs[l], ref);
          expect(typeof shown, `${g.key}: ${ref}`).toBe("string");
          expect(shown, `${g.key}: ${ref}`).not.toMatch(/[{}]/);
        }
        expect(guideParts(text).filter((p) => typeof p === "string").join(""), g.key).not.toMatch(/\[\[|\]\]/);
      }
    }
  });
  it("names the same buttons in both languages, step by step", () => {
    for (const g of tasks)
      for (let i = 1; i <= g.steps; i++) {
        const key = `guide.tasks.${g.key}.s${i}`;
        expect(refs(find(langs.km, key) as string).sort(), key).toEqual(refs(find(langs.en, key) as string).sort());
      }
  });
  it("leaves out what the institution has switched off", () => {
    const keys = guideFor("teacher", (m) => m === "attendance").map((g) => g.key);
    expect(keys).toContain("attendance");
    expect(keys).not.toContain("marks");
    expect(keys).not.toContain("offline");
    expect(keys).toContain("account");
  });
});
