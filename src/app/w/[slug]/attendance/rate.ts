// Pure, browser-safe copy of the first-release attendance formula (server: computeRate in
// src/server/services/attendance.ts). Used for live totals on the register screen.
// Late counts as attended; excused and unmarked are excluded from the denominator.
export const MARK_KEYS = ["present", "late", "absent", "excused"] as const;
export type MarkKey = (typeof MARK_KEYS)[number];

export interface LiveRate {
  present: number;
  late: number;
  absent: number;
  excused: number;
  unmarked: number;
  attended: number;
  eligible: number;
  rate: number | null;
}

export function liveRate(marks: (MarkKey | null)[]): LiveRate {
  const c = { present: 0, late: 0, absent: 0, excused: 0, unmarked: 0 };
  for (const m of marks) {
    if (m === null) c.unmarked++;
    else c[m]++;
  }
  const attended = c.present + c.late;
  const eligible = attended + c.absent;
  return { ...c, attended, eligible, rate: eligible ? attended / eligible : null };
}

/** Same rounding as the server's formatRate: one decimal, trailing ".0" dropped. */
export function pct(rate: number | null): string {
  return rate === null ? "—" : `${(Math.round(rate * 1000) / 10).toFixed(1).replace(/\.0$/, "")}%`;
}
