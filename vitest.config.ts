import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src"), "server-only": path.resolve(import.meta.dirname, "tests/server-only-stub.ts") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // By default one processor stays free, which on the small computers of Vercel and GitHub means one file at a time.
    maxWorkers: process.env.CI ? "100%" : undefined,
    env: { TAMDAN_DB: "memory", DATABASE_URL: "", POSTGRES_URL: "", NODE_ENV: "test" },
  },
});
