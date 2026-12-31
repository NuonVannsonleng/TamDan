// The sheet for the Khmer reader: nothing gets lost on the way there and back, and a slip changes nothing.
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { corrections, put, sheet, type Tree } from "@/lib/khmer-review";

const en: Tree = { a: { hello: "Hello {name}", yes: "Yes", plus: "+ Add" }, b: "Yes" };
const km: Tree = { a: { hello: "សួស្តី {name}", yes: "បាទ", plus: "+ បន្ថែម" }, b: "ចាស" };
const files = [{ file: "core", part: "core", en, km }];
const KEY = "Key (don't change)", BETTER = "Better Khmer (only if wrong)";
const rows = () => Papa.parse<Record<string, string>>(sheet(files).slice(1), { header: true }).data;
const back = (change: (r: Record<string, string>[]) => void) => { const r = rows(); change(r); return corrections("\uFEFF" + Papa.unparse(r), files); };

describe("Khmer review sheet", () => {
  it("lists every text and points out different translations of the same words", () => {
    const r = rows();
    expect(r.map((x) => x[KEY])).toEqual(["core:a.hello", "core:a.yes", "core:a.plus", "core:b"]);
    expect(r.map((x) => !!x.Comment)).toEqual([false, true, false, true]);
  });
  it("changes only what was corrected", () => {
    const { changes, problems } = back((r) => { r[0][BETTER] = "ជំរាបសួរ {name}"; r[1][BETTER] = "បាទ"; r[2][BETTER] = "+ ថែម"; });
    expect(problems).toEqual([]);
    expect(changes).toEqual([{ file: "core", key: "a.hello", text: "ជំរាបសួរ {name}" }, { file: "core", key: "a.plus", text: "+ ថែម" }]);
    const copy = structuredClone(km);
    for (const c of changes) put(copy, c.key, c.text);
    expect(copy).toEqual({ a: { hello: "ជំរាបសួរ {name}", yes: "បាទ", plus: "+ ថែម" }, b: "ចាស" });
  });
  it.each([
    ["a lost {name}", (r: Record<string, string>[]) => { r[0][BETTER] = "ជំរាបសួរ"; }, /exactly \{name\}/],
    ["English text", (r: Record<string, string>[]) => { r[1][BETTER] = "Yeah"; }, /no Khmer/],
    ["a changed key", (r: Record<string, string>[]) => { r[1][KEY] = "core:x"; r[1][BETTER] = "បាទ!"; }, /no longer exists/],
    ["an older English text", (r: Record<string, string>[]) => { r[1].English = "Yep"; r[1][BETTER] = "បាទ!"; }, /has changed/],
  ])("refuses %s, and then changes nothing at all", (_, slip, why) => {
    const { changes, problems } = back((r) => { r[3][BETTER] = "មែន"; slip(r); });
    expect(changes).toEqual([]);
    expect(problems.join()).toMatch(why);
  });
  it("refuses another file", () => expect(corrections("a,b\n1,2", files).problems).toHaveLength(1));
});
