import { deliverDue } from "./services/messaging-core";

const EVERY_MS = 20_000;
const g = globalThis as unknown as { __tamdanWorker?: NodeJS.Timeout };

/**
 * One timer per server process. Several processes may run it: deliveries are claimed with row locks.
 * On hosting without a long-running process, set TAMDAN_MESSAGE_WORKER=0 and call deliverDue() from
 * the host's scheduler instead.
 */
export function startMessageWorker() {
  if (g.__tamdanWorker) return;
  let busy = false;
  g.__tamdanWorker = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await deliverDue();
    } catch (e) {
      console.error("[messaging] worker run failed:", (e as Error)?.name);
    } finally {
      busy = false;
    }
  }, EVERY_MS);
  g.__tamdanWorker.unref?.();
}
