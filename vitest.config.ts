import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src"), "server-only": path.resolve(import.meta.dirname, "tests/server-only-stub.ts") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/postgres-setup.ts"],
    // Tests start several refused actions at once and look at them one by one. On a real server a later one
    // can be refused before its turn. An action nobody waits for still fails the normal run.
    onUnhandledError: (e) => (process.env.TEST_PG_URL && "messageKey" in e ? false : undefined),
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // By default one processor stays free, which on the small computers of Vercel and GitHub means one file at a time.
    maxWorkers: process.env.CI ? "100%" : undefined,
    env: { TAMDAN_DB: "memory", DATABASE_URL: "", POSTGRES_URL: "", NODE_ENV: "test" },
  },
});
