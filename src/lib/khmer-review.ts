// The sheet a Khmer reader corrects, and putting the corrections back. Used by scripts/khmer.ts only.
import Papa from "papaparse";

export type Tree = { [k: string]: string | Tree };
export interface SheetRow {
  key: string;
  part: string;
  english: string;
  khmer: string;
  better: string;
  comment: string;
}
const HEAD: Record<keyof SheetRow, string> = { key: "Key (don't change)", part: "Part of TamDan", english: "English", khmer: "Khmer now", better: "Better Khmer (only if wrong)", comment: "Comment" };
const FIELDS = Object.keys(HEAD) as (keyof SheetRow)[];

export function flat(tree: Tree, at = ""): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]) => (typeof v === "string" ? [[at + k, v] as [string, string]] : flat(v, `${at}${k}.`)));
}

/** What the program fills in, such as {name} or [[common.save]]. */
const holes = (s: string) => (s.match(/\{\w+\}|\[\[[\w.]+\]\]/g) ?? []).sort().join(" ");

/** The same English words translated in more than one way: worth a look, not always wrong. */
export function unequal(rows: Pick<SheetRow, "english" | "khmer">[]): Set<string> {
  const seen = new Map<string, Set<string>>();
  for (const r of rows) seen.set(r.english, (seen.get(r.english) ?? new Set()).add(r.khmer));
  return new Set([...seen].filter(([, k]) => k.size > 1).map(([e]) => e));
}

export function sheet(files: { file: string; part: string; en: Tree; km: Tree }[]): string {
  const rows = files.flatMap(({ file, part, en, km }) => {
    const k = new Map(flat(km));
    return flat(en).map(([key, english]): SheetRow => ({ key: `${file}:${key}`, part, english, khmer: k.get(key) ?? "", better: "", comment: "" }));
  });
  const twice = unequal(rows);
  for (const r of rows) {
    if (!r.khmer) r.comment = "Not translated yet";
    else if (r.khmer === r.english && /[a-z]{3}/i.test(r.english)) r.comment = "Same as English";
    else if (twice.has(r.english)) r.comment = "Same English has another Khmer text elsewhere";
  }
  // The byte order mark lets Excel read Khmer; "=" at the start would be taken for a formula.
  return "\uFEFF" + Papa.unparse({ fields: FIELDS.map((f) => HEAD[f]), data: rows.map((r) => FIELDS.map((f) => r[f])) }, { escapeFormulae: true });
}

export interface Correction {
  file: string;
  key: string;
  text: string;
}

/** Reads a corrected sheet. Nothing is changed when one row can't be used: the reasons are listed. */
export function corrections(csv: string, files: { file: string; en: Tree; km: Tree }[]): { changes: Correction[]; problems: string[] } {
  const { data } = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: "greedy" });
  const changes: Correction[] = [];
  const problems: string[] = [];
  const known = new Map<string, { en: string; km: string }>(files.flatMap((f) => { const km = new Map(flat(f.km)); return flat(f.en).map(([k, en]) => [`${f.file}:${k}`, { en, km: km.get(k) ?? "" }] as const); }));
  if (data.length && !(HEAD.key in data[0] && HEAD.better in data[0])) return { changes, problems: ["This isn't the review sheet: its columns are missing."] };
  for (const r of data) {
    const text = (r[HEAD.better] ?? "").trim().normalize("NFC");
    if (!text) continue;
    const key = (r[HEAD.key] ?? "").trim();
    const now = known.get(key);
    if (!now) problems.push(`${key}: this text no longer exists.`);
    else if (now.en !== (r[HEAD.english] ?? "").replace(/^'(?=[=+\-@])/, "")) problems.push(`${key}: the English text has changed since the sheet was made.`);
    else if (holes(text) !== holes(now.en)) problems.push(`${key}: must contain exactly ${holes(now.en) || "no words in brackets"}.`);
    else if (!/[\u1780-\u17ff]/.test(text) && /[\u1780-\u17ff]/.test(now.km)) problems.push(`${key}: the correction has no Khmer letters.`);
    else if (text !== now.km) changes.push({ file: key.slice(0, key.indexOf(":")), key: key.slice(key.indexOf(":") + 1), text });
  }
  return { changes: problems.length ? [] : changes, problems };
}

export function put(tree: Tree, key: string, text: string) {
  const path = key.split(".");
  const last = path.pop()!;
  let at = tree;
  for (const p of path) at = (at[p] ??= {}) as Tree;
  at[last] = text;
}
