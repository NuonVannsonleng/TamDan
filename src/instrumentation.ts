/** Runs once when the server starts: sends due messages and retries failed ones in the background. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.TAMDAN_MESSAGE_WORKER === "0" || process.env.VERCEL) return;
  const { startMessageWorker } = await import("./server/worker");
  startMessageWorker();
}
