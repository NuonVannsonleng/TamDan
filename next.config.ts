import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // Browsers ignore this over plain http, so it changes nothing on localhost.
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  // The Content-Security-Policy is different for every request: see src/proxy.ts.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// A public demo site must not end up in search results.
if (process.env.TAMDAN_DEMO_SITE === "1") securityHeaders.push({ key: "X-Robots-Tag", value: "noindex, nofollow" });

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // Vercel refuses requests above 4.5 MB before they reach the app; the upload forms use this limit.
  env: { UPLOAD_LIMIT_MB: process.env.VERCEL ? "4" : "16" },
  // The embedded database is never used on Vercel.
  outputFileTracingExcludes: process.env.VERCEL ? { "/*": ["node_modules/@electric-sql/pglite/**"] } : undefined,
  // CSV imports accept files up to 2 MB (see previewImport); allow room for form encoding.
  // src/proxy.ts makes Next.js buffer requests, by default only 10 MB of them: a larger upload would be cut off.
  experimental: { serverActions: { bodySizeLimit: "16mb" }, proxyClientMaxBodySize: "17mb" },
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Never let shared caches keep private workspace responses.
      { source: "/w/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
