import { describe, expect, it } from "vitest";
import { bandFor, bandProblems, gpa, isPass, round2, weightedPercent, type Band } from "@/lib/grading";

const bands: Band[] = [
  { label: "A", minPercent: 85, gradePoints: 4, isPassing: true },
  { label: "B", minPercent: 70, gradePoints: 3, isPassing: true },
  { label: "C", minPercent: 50, gradePoints: 2, isPassing: true },
  { label: "F", minPercent: 0, gradePoints: 0, isPassing: false },
];

describe("grading arithmetic", () => {
  it("weights items, skips excused and ungraded, counts absent as zero", () => {
    expect(
      weightedPercent([
        { score: 18, maxScore: 20, weight: 1, mark: "graded" }, // 90
        { score: 60, maxScore: 100, weight: 2, mark: "graded" }, // 60 ×2
        { score: null, maxScore: 10, weight: 1, mark: "excused" },
        { score: null, maxScore: 10, weight: 1, mark: "graded" },
      ]),
    ).toBe(70);
    expect(weightedPercent([{ score: null, maxScore: 10, weight: 1, mark: "absent" }])).toBe(0);
    expect(weightedPercent([{ score: null, maxScore: 10, weight: 1, mark: "excused" }])).toBeNull();
  });
  it("picks bands at boundaries and decides passing", () => {
    expect(bandFor(85, bands)?.label).toBe("A");
    expect(bandFor(84.99, bands)?.label).toBe("B");
    expect(bandFor(0, bands)?.label).toBe("F");
    expect(isPass(49.99, 50, bands)).toBe(false);
    expect(isPass(55, 50, [])).toBe(true);
    expect(isPass(null, 50, bands)).toBeNull();
  });
  it("computes a credit-weighted GPA", () => {
    expect(gpa([{ gradePoints: 4, creditsAttempted: 3, creditsEarned: 3 }, { gradePoints: 2, creditsAttempted: 1, creditsEarned: 1 }])).toBe(3.5);
    expect(gpa([{ gradePoints: 4, creditsAttempted: null, creditsEarned: null }, { gradePoints: 3, creditsAttempted: null, creditsEarned: null }])).toBe(3.5);
    expect(gpa([{ gradePoints: null, creditsAttempted: 3, creditsEarned: 0 }])).toBeNull();
  });
  it("rounds half away from zero and validates bands", () => {
    expect(round2(94.735)).toBe(94.74);
    expect(bandProblems(bands)).toEqual([]);
    expect(bandProblems([{ label: "A", minPercent: 50, gradePoints: 4, isPassing: true }])).toContain("grading.bandNeedsZero");
  });
});
