// Template-aware labels and small formatting helpers shared by the academics screens
// (classes, calendar, timetable, setup). Pure functions: safe on server and client.
import { TEMPLATES, type InstitutionType, type LabelKey, type ListKey, type Template } from "@/lib/templates";
import type { TFn } from "@/lib/i18n";

export interface LabelSource {
  type: InstitutionType;
  labels: Partial<Record<LabelKey | ListKey, string>>;
}

/** Institution label override, else the template default. Labels change display only. */
export function labeler(inst: LabelSource, t: TFn) {
  const tpl: Template = TEMPLATES[inst.type] ?? TEMPLATES.custom;
  const label = (k: LabelKey) => inst.labels?.[k]?.trim() || t(tpl.labels[k]);
  /** Display name for a section kind, following the template's vocabulary. */
  const kind = (k: string) => (k === "homeroom" ? label("homeroom") : k === tpl.defaultSectionKind ? label("section") : t(`label.${k}`));
  return { tpl, label, kind };
}

/** The institution's own name for a list, else the template's: "Students", "Trainees", "Pupils". */
export const listName = (inst: LabelSource, t: TFn, k: ListKey) => inst.labels?.[k]?.trim() || t((TEMPLATES[inst.type] ?? TEMPLATES.custom).lists[k]);

export const SECTION_KINDS = ["homeroom", "section", "cohort", "group"] as const;

/** Format an ISO date (YYYY-MM-DD) without time-zone drift. */
export function fmtDate(iso: string | null | undefined, locale: string, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }) {
  if (!iso) return "";
  return new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
}

export const hm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

export function firstParam(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Periods as an indented option list (year → terms). */
export function periodOptions(periods: { id: string; parent_id: string | null; name: string; status: string; start_date: string }[], closedSuffix: string) {
  return periodTree(periods).flatMap(({ period: p, children }) => [
    { value: p.id, label: p.name + (p.status === "closed" ? ` (${closedSuffix})` : "") },
    ...children.map((c) => ({ value: c.id, label: `— ${c.name}` + (c.status === "closed" ? ` (${closedSuffix})` : "") })),
  ]);
}

/** Top-level periods (newest first) with their sub-periods in date order. */
export function periodTree<P extends { id: string; parent_id: string | null; start_date: string }>(periods: P[]): { period: P; children: P[] }[] {
  const tops = periods.filter((p) => !p.parent_id || !periods.some((q) => q.id === p.parent_id)).sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
  return tops.map((p) => ({ period: p, children: periods.filter((q) => q.parent_id === p.id).sort((a, b) => (a.start_date < b.start_date ? -1 : 1)) }));
}

/** The period to preselect: a sub-period (term/semester) covering today, else a top period covering today, else the newest. */
export function currentPeriodId(periods: { id: string; parent_id: string | null; start_date: string; end_date: string; status: string }[], today: string, preferSub: boolean) {
  const open = periods.filter((p) => p.status !== "closed");
  const covering = open.filter((p) => p.start_date <= today && p.end_date >= today);
  const sub = covering.find((p) => p.parent_id);
  const top = covering.find((p) => !p.parent_id);
  if (preferSub && sub) return sub.id;
  if (top) return top.id;
  if (preferSub) {
    const nextSub = open.filter((p) => p.parent_id && p.end_date >= today).sort((a, b) => (a.start_date < b.start_date ? -1 : 1))[0];
    if (nextSub) return nextSub.id;
  }
  return open.filter((p) => !p.parent_id).sort((a, b) => (a.start_date < b.start_date ? 1 : -1))[0]?.id ?? "";
}
