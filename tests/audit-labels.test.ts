// The audit log and the history of a person name every event in both languages.
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { systemQuery } from "@/server/db";
import { seeded } from "./acceptance/helpers";

const label = (l: string) => JSON.parse(fs.readFileSync(`messages/${l}/core.json`, "utf8")).audit.actions as Record<string, string>;
const key = (a: string) => a.replace(/\./g, "_");
// Names put together in the code: every value the variable part can have.
const PARTS: Record<string, string[]> = {
  admission_cycle: ["opened", "closed"],
  leave: ["requested", "approved", "declined", "withdrawn", "cancelled"],
  subscription: ["payment_recorded", "credit_recorded"],
  "platform.institution_": ["active", "suspended"],
  "student.status_": ["active", "withdrawn", "graduated", "archived"],
};
const built = new Set<string>();
const inCode = () => {
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith(".ts"))
        for (const call of fs.readFileSync(p, "utf8").matchAll(/\baudit\(\s*[^;]{0,260}/g))
          for (const m of call[0].matchAll(/"([a-z_]+\.[a-zA-Z_]+)"/g)) found.add(m[1]);
      if (p.endsWith(".ts")) for (const m of fs.readFileSync(p, "utf8").matchAll(/\baudit\([^;`]{0,200}`([a-z_.]+?)\.?\$\{/g)) built.add(m[1]);
    }
  };
  walk("src/server");
  return [...found];
};

describe("audit labels", () => {
  beforeAll(seeded);
  it.each(["en", "km"])("every event written by the code has a name (%s)", (l) => {
    const names = label(l);
    const actions = inCode();
    expect(actions.length).toBeGreaterThan(200);
    expect(actions.filter((a) => !names[key(a)])).toEqual([]);
  });
  it.each(["en", "km"])("so has every event name put together from parts (%s)", (l) => {
    inCode();
    expect([...built].sort()).toEqual(Object.keys(PARTS).sort()); // a new one belongs in PARTS
    const all = Object.entries(PARTS).flatMap(([k, v]) => v.map((x) => (k.endsWith("_") ? `${k}${x}` : `${k}.${x}`)));
    expect(all.filter((a) => !label(l)[key(a)])).toEqual([]);
  });
  it("so has every event in the demo data", async () => {
    const rows = await systemQuery<{ action: string }>("select distinct action from audit_events");
    expect(rows.map((r) => r.action).filter((a) => !label("en")[key(a)])).toEqual([]);
  });
});
