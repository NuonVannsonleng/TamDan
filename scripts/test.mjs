// Runs Vitest with a normalised working directory. On Windows, a lower-case drive letter
// (e.g. "d:\\TamDan" from Git Bash) makes Vitest load two module instances and every suite
// fails with "Cannot read properties of undefined (reading 'config')".
import { spawnSync } from "node:child_process";
import path from "node:path";

let cwd = process.cwd();
if (process.platform === "win32" && /^[a-z]:/.test(cwd)) cwd = cwd[0].toUpperCase() + cwd.slice(1);
const bin = path.join(cwd, "node_modules", "vitest", "vitest.mjs");
// The host runs the tests before it publishes, with its own settings around. They must never reach a test:
// not the address of a real database, and nothing that changes how TamDan behaves.
const HOST = /^(TAMDAN_|VERCEL|SUPABASE_|POSTGRES_|DATABASE_|NEXT_PUBLIC_|PG|BAKONG_|TELEGRAM_|RESEND_|EMAIL_)|^(CRON_SECRET|APP_URL)$/;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !HOST.test(k)));
const r = spawnSync(process.execPath, [bin, ...process.argv.slice(2)], { cwd, stdio: "inherit", env });
process.exit(r.status ?? 1);
