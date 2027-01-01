// npm run khmer:sheet                      writes khmer-review.csv for a Khmer reader (Excel, Google Sheets)
// npm run khmer:apply -- <corrected.csv>   puts the corrections into messages/km
import fs from "node:fs";
import { corrections, put, sheet, type Tree } from "../src/lib/khmer-review";

// What families, students and teachers read first comes first.
const FIRST = ["welcome", "home", "guide", "core", "attendance", "comms", "assignments", "fees", "khqr", "gradebook", "privacy"];
const read = (l: string, f: string) => JSON.parse(fs.readFileSync(`messages/${l}/${f}.json`, "utf8")) as Tree;
const names = fs.readdirSync("messages/en").map((f) => f.replace(/\.json$/, ""));
const files = [...FIRST.filter((f) => names.includes(f)), ...names.filter((f) => !FIRST.includes(f))].map((file) => ({ file, part: file, en: read("en", file), km: read("km", file) }));

const [what, path] = process.argv.slice(2);
if (what === "sheet") {
  const out = path ?? "khmer-review.csv";
  if (fs.existsSync(out)) throw new Error(`${out} is already there. It may hold corrections: move it first, or give another name.`);
  fs.writeFileSync(out, sheet(files));
  console.log(`Written: ${out}`);
} else if (what === "apply" && path) {
  const { changes, problems } = corrections(fs.readFileSync(path, "utf8"), files);
  if (problems.length) {
    console.error(`Nothing was changed. ${problems.length} rows need a look:\n${problems.join("\n")}`);
    process.exit(1);
  }
  for (const c of changes) put(files.find((f) => f.file === c.file)!.km, c.key, c.text);
  for (const f of files) if (changes.some((c) => c.file === f.file)) fs.writeFileSync(`messages/km/${f.file}.json`, JSON.stringify(f.km, null, 2) + "\n");
  console.log(`${changes.length} texts changed. Now run: npm run check`);
} else {
  console.error("Use: npm run khmer:sheet   or   npm run khmer:apply -- corrected.csv");
  process.exit(1);
}
