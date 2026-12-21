// CSV helpers. Exports start with a UTF-8 BOM so spreadsheet apps read Khmer correctly, and every
// text cell that could be interpreted as a formula is neutralised with a leading apostrophe.

const FORMULA_START = /^[=+\-@\t\r]/;

export function neutralize(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (typeof v === "string" && FORMULA_START.test(s)) s = "'" + s;
  return s;
}

function quote(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map((h) => quote(neutralize(h))).join(",")];
  for (const r of rows) lines.push(r.map((c) => quote(neutralize(c))).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export function normalizeName(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s.,'’\-_]+/g, " ")
    .trim();
}
