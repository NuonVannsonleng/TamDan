import { getDb } from "../src/server/db/index";
import { loadEnv } from "./env";
loadEnv();
const db = await getDb(); // getDb applies pending migrations
console.log(`Database ready (${db.engine}).`);
await db.close();
