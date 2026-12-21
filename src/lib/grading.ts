// Shared grading arithmetic (phase 2). Pure functions, used by the gradebook, final course
// results, report cards, transcripts and prerequisite checks so every screen computes the same
// numbers. Grading scales are configured by each institution; nothing here assumes a country.

export interface Band {
  label: string;
  minPercent: number;
  gradePoints: number | null;
  isPassing: boolean;
}

export interface ScoredItem {
  /** Score achieved, or null when not graded. */
  score: number | null;
  maxScore: number;
  weight: number;
  /** "excused" items are left out entirely; "absent"/"missing" count as zero. */
  mark: "graded" | "absent" | "excused" | "missing";
}

/** Round half away from zero to 2 decimals, avoiding binary float surprises like 94.735 → 94.73. */
export function round2(n: number): number {
  return Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
}

/** Percentage of one item, or null when it does not count. */
export function itemPercent(i: ScoredItem): number | null {
  if (i.mark === "excused") return null;
  if (i.mark === "absent" || i.mark === "missing") return 0;
  if (i.score === null) return null;
  return (i.score / i.maxScore) * 100;
}

/**
 * Weighted average percentage. Each item contributes its percentage times its weight.
 * Items that are excused or not yet graded are left out; returns null if nothing counts.
 */
export function weightedPercent(items: ScoredItem[]): number | null {
  let sum = 0;
  let weights = 0;
  for (const i of items) {
    const p = itemPercent(i);
    if (p === null || i.weight <= 0) continue;
    sum += p * i.weight;
    weights += i.weight;
  }
  return weights > 0 ? round2(sum / weights) : null;
}

/** The band whose minimum is the highest one not above the percentage. */
export function bandFor(percent: number | null, bands: Band[]): Band | null {
  if (percent === null) return null;
  const sorted = [...bands].sort((a, b) => b.minPercent - a.minPercent);
  return sorted.find((b) => percent >= b.minPercent) ?? null;
}

/** Passing uses the band when bands exist, otherwise the scheme's pass percentage. */
export function isPass(percent: number | null, passPercent: number, bands: Band[]): boolean | null {
  if (percent === null) return null;
  if (bands.length) return bandFor(percent, bands)?.isPassing ?? false;
  return percent >= passPercent;
}

export interface CreditResult {
  gradePoints: number | null;
  creditsAttempted: number | null;
  creditsEarned: number | null;
}

/**
 * Credit-weighted GPA: Σ(points × credits) / Σ(credits attempted), over results that have
 * both grade points and credits. Without credits, every result counts with weight 1.
 * Returns null when no result carries grade points.
 */
export function gpa(results: CreditResult[]): number | null {
  const withPoints = results.filter((r) => r.gradePoints !== null);
  if (!withPoints.length) return null;
  const useCredits = withPoints.every((r) => r.creditsAttempted !== null && r.creditsAttempted > 0);
  let num = 0;
  let den = 0;
  for (const r of withPoints) {
    const w = useCredits ? (r.creditsAttempted as number) : 1;
    num += (r.gradePoints as number) * w;
    den += w;
  }
  return den > 0 ? round2(num / den) : null;
}

export function sumCredits(results: CreditResult[], key: "creditsAttempted" | "creditsEarned"): number {
  return round2(results.reduce((s, r) => s + (r[key] ?? 0), 0));
}

/** Validate a band list: unique labels and minimums, values within 0–100, one band at 0. */
export function bandProblems(bands: Band[]): string[] {
  const problems: string[] = [];
  const labels = new Set<string>();
  const mins = new Set<number>();
  for (const b of bands) {
    if (!b.label.trim()) problems.push("grading.bandLabelRequired");
    if (labels.has(b.label.trim().toLowerCase())) problems.push("grading.bandLabelDuplicate");
    labels.add(b.label.trim().toLowerCase());
    if (b.minPercent < 0 || b.minPercent > 100) problems.push("grading.bandRange");
    if (mins.has(b.minPercent)) problems.push("grading.bandMinDuplicate");
    mins.add(b.minPercent);
    if (b.gradePoints !== null && b.gradePoints < 0) problems.push("grading.bandPoints");
  }
  if (bands.length && !bands.some((b) => b.minPercent === 0)) problems.push("grading.bandNeedsZero");
  return [...new Set(problems)];
}
