// Turns a copy of somebody's data into a page to read or a JSON file for another program.
import { minorToDecimal } from "@/lib/money";

export interface Section {
  /** Name of the list, e.g. "attendance_entries". */
  title: string;
  rows: Record<string, unknown>[];
}
export interface Copy {
  /** Whose data this is, and who holds it. */
  name: string;
  holder: string;
  madeAt: Date;
  notes: string[];
  sections: Section[];
}

const words = (s: string) => {
  const w = s.replace(/_minor$/, "").replaceAll("_", " ");
  return w[0].toUpperCase() + w.slice(1);
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function value(row: Record<string, unknown>, key: string): unknown {
  const v = row[key];
  if (v === null || v === undefined || v === "") return null;
  if (key.endsWith("_minor") && typeof row.currency === "string") return `${minorToDecimal(Number(v), row.currency)} ${row.currency}`;
  if (v instanceof Date) return v.toISOString();
  return v;
}

/** Without the empty columns: a list of nothing helps nobody. */
function tidy(s: Section): Section {
  return { title: words(s.title), rows: s.rows.map((r) => Object.fromEntries(Object.keys(r).flatMap((k) => (value(r, k) === null ? [] : [[words(k), value(r, k)]])))) };
}

export function asJson(c: Copy): string {
  return JSON.stringify({ person: c.name, heldBy: c.holder, madeAt: c.madeAt.toISOString(), notes: c.notes, data: Object.fromEntries(c.sections.map(tidy).map((s) => [s.title, s.rows])) }, null, 2);
}

export function asHtml(c: Copy, lang: string): string {
  const show = (v: unknown) => (v === undefined ? "" : v === true ? "Yes" : v === false ? "No" : typeof v === "object" ? JSON.stringify(v) : String(v).replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d).*Z$/, "$1 $2 UTC"));
  const table = (s: Section) => {
    const cols = [...new Set(s.rows.flatMap((r) => Object.keys(r)))];
    if (s.rows.length === 1) return `<table>${cols.map((k) => `<tr><th scope="row">${esc(k)}</th><td>${esc(show(s.rows[0][k]))}</td></tr>`).join("")}</table>`;
    return `<table><thead><tr>${cols.map((k) => `<th scope="col">${esc(k)}</th>`).join("")}</tr></thead><tbody>${s.rows.map((r) => `<tr>${cols.map((k) => `<td>${esc(show(r[k]))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  };
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(c.name)}</title><style>
body{font:15px/1.5 system-ui,"Noto Sans Khmer",sans-serif;color:#122746;max-width:1100px;margin:2rem auto;padding:0 1rem}h1{font-size:1.6rem;margin:0}h2{font-size:1.1rem;margin:2rem 0 .5rem}
div{overflow-x:auto}table{border-collapse:collapse;font-size:.85rem}th,td{border:1px solid #d5dde8;padding:.35rem .6rem;text-align:left;vertical-align:top}th{background:#f1f5fa}@media print{div{overflow:visible}}
</style></head><body><h1>${esc(c.name)}</h1><p>${esc(c.holder)}<br>${c.madeAt.toISOString().slice(0, 16).replace("T", " ")} UTC</p>${c.notes.map((n) => `<p>${esc(n)}</p>`).join("")}${c.sections
    .map(tidy)
    .map((s) => `<h2>${esc(s.title)} (${s.rows.length})</h2><div>${table(s)}</div>`)
    .join("")}</body></html>`;
}
