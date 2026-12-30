import { timingSafeEqual } from "node:crypto";
import { runDueWork } from "@/server/worker";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Called by the host's scheduler with "Authorization: Bearer <CRON_SECRET>" (Vercel does this by itself). */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  if (!secret || secret.length < 16 || got.length !== want.length || !timingSafeEqual(got, want)) return new Response("Not found", { status: 404 });
  const ok = await runDueWork({ all: true });
  return Response.json({ ok }, { status: ok ? 200 : 500 });
}
