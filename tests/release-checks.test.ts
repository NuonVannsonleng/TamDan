// Things that are easy to break without noticing: translations, the page security policy, and publishing.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { NextRequest } from "next/server";
import { messagesFor } from "@/lib/messages";
import { en, km } from "../messages";
import { config, proxy } from "@/proxy";

const keys = (files: object[]) => {
  const out: Record<string, string> = {};
  const walk = (o: object, p: string) => {
    for (const [k, v] of Object.entries(o)) if (!k.startsWith("_")) typeof v === "object" ? walk(v, `${p}${k}.`) : (out[p + k] = String(v));
  };
  files.forEach((f) => walk(f, ""));
  return out;
};
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();

describe("translations", () => {
  it("exist in both languages with the same variable parts", () => {
    const [e, k] = [keys(en), keys(km)];
    expect(Object.keys(e).filter((x) => !(x in k))).toEqual([]);
    expect(Object.keys(k).filter((x) => !(x in e))).toEqual([]);
    expect(Object.keys(e).filter((x) => [...new Set(holes(e[x]).split(","))].join() !== [...new Set(holes(k[x]).split(","))].join())).toEqual([]);
    expect(Object.keys(messagesFor("km")).length).toBeGreaterThan(6000);
  });
});

describe("page security policy", () => {
  const get = () => proxy(new NextRequest("http://localhost/signin")).headers;
  it("runs only scripts with this request's nonce", () => {
    const policy = get().get("content-security-policy")!;
    const script = policy.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(script).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/]{22}==' 'strict-dynamic'$/);
    for (const d of ["object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"]) expect(policy.split("; ")).toContain(d);
    expect(get().get("content-security-policy")).not.toBe(policy);
    // Next.js finds the nonce in the request, not in the answer.
    expect(get().get("x-middleware-override-headers")).toContain("content-security-policy");
  });
  it("covers every page and leaves files and APIs alone", () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ["/", "/signin", "/w/sunrise-demo/fees", "/platform", "/offline", "/icons-of-the-school"]) expect(re.test(p), p).toBe(true);
    for (const p of ["/api/cron", "/_next/static/x.js", "/icons/icon.svg", "/i18n/en-0123456789abcdef.json", "/sw.js", "/manifest.webmanifest"]) expect(re.test(p), p).toBe(false);
  });
});

describe("publishing", () => {
  it("checks before it touches the database or builds", () => {
    const { buildCommand } = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
    expect(buildCommand).toBe("npm run check && npm run db:deploy && npm run build");
    expect(JSON.parse(fs.readFileSync("package.json", "utf8")).scripts.check).toBe("npm run lint && npm test");
  });
  it("tests see no database address or other setting of the host", () => {
    expect(Object.keys(process.env).filter((k) => /^(TAMDAN_(?!DB$)|VERCEL|SUPABASE|NEXT_PUBLIC_|PG|BAKONG|TELEGRAM)|CRON_SECRET|APP_URL/.test(k))).toEqual([]);
    expect([process.env.DATABASE_URL, process.env.POSTGRES_URL, process.env.TAMDAN_DB]).toEqual(["", "", "memory"]);
  });
});
