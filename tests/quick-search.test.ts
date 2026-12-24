// Quick search (Ctrl+K): it finds what a person may open, and says nothing about the rest.
import { beforeAll, describe, expect, it } from "vitest";
import { seeded, demoCtx } from "./acceptance/helpers";
import { systemQuery } from "@/server/db";
import type { WorkspaceCtx } from "@/server/access/context";
import { quickSearch, searchScope } from "@/server/services/quick-search";

const as = (l: string, school = "sunrise") => demoCtx(`${school}.${l}`, `${school}-demo`);

describe("quick search", () => {
  let owner: WorkspaceCtx, teacher: WorkspaceCtx;
  beforeAll(async () => {
    await seeded();
    [owner, teacher] = await Promise.all([as("owner"), as("teacher2")]);
  });

  it("finds students, staff and classes for the owner, a few of each", async () => {
    const people = (await quickSearch(owner, "a")).people;
    expect(people.filter((p) => p.kind === "student").length).toBe(5);
    expect(people.some((p) => p.kind === "employee")).toBe(true);
    const seven = await quickSearch(owner, "  grade 7A ");
    expect(seven.classes.map((c) => c.name)).toContain("Grade 7A");
    const one = people[0]!;
    expect((await quickSearch(owner, one.detail)).people).toMatchObject([{ id: one.id, kind: "student" }]);
    expect((await quickSearch(owner, "a")).more).toBe(true);
  });

  it("gives a teacher only the students in their own classes, and no staff records", async () => {
    const mine = await systemQuery<{ id: string }>(
      "select distinct person_id as id from enrollments where section_id = any($1::uuid[]) and start_date <= $2 and (end_date is null or end_date >= $2)",
      [teacher.teachingSectionIds, teacher.today],
    );
    const ids = new Set(mine.map((r) => r.id));
    let seen = 0;
    for (const letter of "aeiosk") {
      const r = await quickSearch(teacher, letter);
      for (const p of r.people) {
        expect(p.kind).toBe("student");
        expect(ids.has(p.id)).toBe(true);
        seen++;
      }
      for (const c of r.classes) expect(teacher.teachingSectionIds).toContain(c.id);
    }
    expect(seen).toBeGreaterThan(0);
    const other = (await quickSearch(owner, "a")).people.find((p) => p.kind === "student" && !ids.has(p.id));
    if (other) expect((await quickSearch(teacher, other.detail)).people).toEqual([]);
  });

  it("gives students and parents nothing, and never another school's records", async () => {
    const name = (await quickSearch(owner, "a")).people[0]!;
    for (const who of [await as("student"), await as("guardian")]) {
      expect(searchScope(who)).toEqual({ students: false, employees: false, classes: false });
      expect(await quickSearch(who, name.name)).toEqual({ people: [], classes: [], more: false });
    }
    const outsider = await quickSearch(await as("owner", "lotus"), name.name);
    expect(outsider.people.map((p) => p.id)).not.toContain(name.id);
    expect(await quickSearch(owner, "   ")).toEqual({ people: [], classes: [], more: false });
  });
});
