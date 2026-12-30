// What changes on hosting without a process that keeps running, and on the public demo site.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/cron/route";
import { demoPeople, isDemoSite } from "@/server/demo-site";
import { appUrl } from "@/server/auth/mail";
import { X509Certificate } from "node:crypto";
import { connectionOptions, databaseUrl, SUPABASE_ROOT_CA } from "@/server/db/connection";
import { systemQuery } from "@/server/db";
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

  it("finds the database of Neon and of Supabase, and uses the long-session address for migrations", () => {
    for (const k of ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL", "POSTGRES_URL_NON_POOLING"]) vi.stubEnv(k, "");
    expect(databaseUrl()).toBeUndefined();
    vi.stubEnv("POSTGRES_URL", "postgres://supabase-pooled");
    vi.stubEnv("POSTGRES_URL_NON_POOLING", "postgres://supabase-session");
    expect([databaseUrl(), databaseUrl("migrations")]).toEqual(["postgres://supabase-pooled", "postgres://supabase-session"]);
    vi.stubEnv("DATABASE_URL", "postgres://own");
    expect([databaseUrl(), databaseUrl("migrations")]).toEqual(["postgres://own", "postgres://own"]);
  });

  it("always verifies the Supabase server, whatever the address says", () => {
    const o = connectionOptions("postgres://postgres.abc:p%40ss@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=no-verify&supa=base-pooler.x");
    expect(o.connectionString).toBe("postgres://postgres.abc:p%40ss@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres");
    expect(o.ssl).toEqual({ ca: SUPABASE_ROOT_CA, rejectUnauthorized: true });
    expect(new Date(new X509Certificate(SUPABASE_ROOT_CA).validTo).getFullYear()).toBe(2031);
    expect(connectionOptions("postgres://u@db.example.test/x?sslmode=verify-full")).toEqual({ connectionString: "postgres://u@db.example.test/x?sslmode=verify-full" });
  });

  it("has row-level security on every table, so a host's public API shows nothing", async () => {
    expect(await systemQuery("select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity")).toEqual([]);
  });

  it("puts the public address in links when none is set", () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "tamdan.example.test");
    expect(appUrl("/invite/x")).toBe("https://tamdan.example.test/invite/x");
  });
});
