import { deliverDue } from "./services/messaging-core";
import { runSubscriptionTicks } from "./services/subscriptions";
import { deliverWebhooks } from "./services/webhooks-core";
import { checkWaitingPayments } from "./services/online-payments";

const EVERY_MS = 20_000;
const SUBSCRIPTIONS_EVERY_MS = 60 * 60_000;
const g = globalThis as unknown as { __tamdanWorker?: NodeJS.Timeout };

/**
 * One timer per server process. Several processes may run it: deliveries are claimed with row locks.
 * On hosting without a long-running process, set TAMDAN_MESSAGE_WORKER=0 and call deliverDue(),
 * deliverWebhooks(), checkWaitingPayments() and, at least daily, runSubscriptionTicks() from the host's scheduler instead.
 */
export function startMessageWorker() {
  if (g.__tamdanWorker) return;
  let busy = false;
  let subscriptionsAt = 0;
  g.__tamdanWorker = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await deliverDue();
      await deliverWebhooks();
      await checkWaitingPayments();
      if (Date.now() - subscriptionsAt >= SUBSCRIPTIONS_EVERY_MS) {
        subscriptionsAt = Date.now();
        await runSubscriptionTicks();
      }
    } catch (e) {
      console.error("[worker] run failed:", (e as Error)?.name);
    } finally {
      busy = false;
    }
  }, EVERY_MS);
  g.__tamdanWorker.unref?.();
}
