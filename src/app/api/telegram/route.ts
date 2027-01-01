import { handleTelegram, isFromTelegram } from "@/server/services/telegram";

export const dynamic = "force-dynamic";
const MAX_BYTES = 64 * 1024;

/** Telegram calls this when someone writes to the bot. Anything without our secret gets "not found". */
export async function POST(req: Request) {
  if (!isFromTelegram(req.headers.get("x-telegram-bot-api-secret-token"))) return new Response("Not found", { status: 404 });
  const raw = await req.text();
  if (raw.length > MAX_BYTES) return new Response(null, { status: 200 });
  let update: unknown;
  try {
    update = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 200 });
  }
  try {
    // The answer to the chat travels back in our answer, so no second call is needed.
    const reply = await handleTelegram(update);
    return reply ? Response.json(reply) : new Response(null, { status: 200 });
  } catch (e) {
    const code = (e as { code?: string })?.code;
    // Too many messages: be quiet. Any other problem: let Telegram try again later.
    if (code === "rate_limited") return new Response(null, { status: 200 });
    console.error("[telegram] update failed:", (e as Error)?.name);
    return new Response(null, { status: 500 });
  }
}
