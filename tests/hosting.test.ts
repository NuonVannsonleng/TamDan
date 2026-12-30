// What changes on hosting without a process that keeps running, and on the public demo site.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/cron/route";
import { demoPeople, isDemoSite } from "@/server/demo-site";
import { appUrl } from "@/server/auth/mail";
import { seeded } from "./acceptance/helpers";

const call = (authorization?: string) => GET(new Request("http://localhost/api/cron", { headers: authorization ? { authorization } : {} }));

describe("hosting", () => {
  beforeAll(seeded);
  afterEach(() => void vi.unstubAllEnvs());

  it("runs the scheduled work only for the holder of the secret", async () => {
    vi.stubEnv("CRON_SECRET", "");
    for (const a of [undefined, "Bearer ", "Bearer undefined"]) expect((await call(a)).status).toBe(404);
    vi.stubEnv("CRON_SECRET", "a-long-enough-secret");
    expect((await call("Bearer a-long-enough-secreT")).status).toBe(404);
    const r = await call("Bearer a-long-enough-secret");
    expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
  });

  it("offers demo people on the demo site only, and only synthetic ones", async () => {
    expect([isDemoSite(), await demoPeople()]).toEqual([false, undefined]);
    vi.stubEnv("TAMDAN_DEMO_SITE", "1");
    const people = (await demoPeople())!;
    expect(people.length).toBeGreaterThan(15);
    expect(people.every((p) => p.email.endsWith("@demo.tamdan.test") && p.roles.length > 0)).toBe(true);
  });

  it("puts the public address in links when none is set", () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "tamdan.example.test");
    expect(appUrl("/invite/x")).toBe("https://tamdan.example.test/invite/x");
  });
});
