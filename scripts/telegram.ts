// npm run telegram:setup   tells Telegram where TamDan listens (needs APP_URL with https and the bot's settings)
// npm run telegram:check   shows what Telegram knows about the bot, and its last problem
//
// Sends nothing to people. Never prints the token or the secret.
import { loadEnv } from "./env";

loadEnv();
const { TELEGRAM_BOT_TOKEN: token = "", TELEGRAM_BOT_NAME: name = "", TELEGRAM_WEBHOOK_SECRET: secret = "", APP_URL: app = "" } = process.env;

function stop(why: string): never {
  console.error(why);
  process.exit(1);
}

async function call<T>(method: string, body: object = {}): Promise<T> {
  let r: { ok?: boolean; result?: T; description?: string };
  try {
    r = await (await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })).json();
  } catch {
    stop("Telegram can't be reached from here. Try again later.");
  }
  if (!r.ok) stop(`Telegram refused ${method}: ${r.description ?? "no reason given"}`);
  return r.result as T;
}

async function main() {
  const what = process.argv[2];
  if (what !== "setup" && what !== "check") stop("Use: npm run telegram:setup   or   npm run telegram:check");
  if (!token) stop("TELEGRAM_BOT_TOKEN is missing. BotFather in Telegram gives it to you when you make the bot.");
  const me = await call<{ username: string }>("getMe");
  if (me.username.toLowerCase() !== name.toLowerCase()) stop(`TELEGRAM_BOT_NAME is not the name of this bot. It should be: ${me.username}`);
  if (what === "setup") {
    if (!/^[\w-]{24,256}$/.test(secret)) stop("TELEGRAM_WEBHOOK_SECRET must have 24 to 256 letters, digits, _ or -.");
    if (!app.startsWith("https://")) stop("APP_URL must be the https address of the real site.");
    await call("setWebhook", { url: `${app.replace(/\/$/, "")}/api/telegram`, secret_token: secret, allowed_updates: ["message", "my_chat_member"], drop_pending_updates: true });
    console.log("Done. Telegram now tells TamDan when someone writes to the bot.");
  }
  const i = await call<{ url: string; pending_update_count: number; last_error_message?: string; last_error_date?: number }>("getWebhookInfo");
  console.log(`Bot: @${me.username}\nTamDan listens at: ${i.url || "nowhere yet, run npm run telegram:setup"}\nWaiting: ${i.pending_update_count}`);
  if (i.last_error_message) console.log(`Last problem: ${i.last_error_message} (${new Date((i.last_error_date ?? 0) * 1000).toISOString()})`);
}
void main();
