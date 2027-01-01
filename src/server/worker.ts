import { deliverAll } from "./services/messaging-core";
import { sweepFiles } from "./files";
import { tidyFeedback } from "./services/feedback";
import { tidyTelegramLinks } from "./services/telegram";
import { tidySignIns } from "./auth/tidy";
import { sendQueuedMail, tidyMail } from "./auth/mail";
import { runSubscriptionTicks } from "./services/subscriptions";
import { deliverWebhooks } from "./services/webhooks-core";
import { checkWaitingPayments } from "./services/online-payments";

const EVERY_MS = 20_000;
const SUBSCRIPTIONS_EVERY_MS = 60 * 60_000;
const g = globalThis as unknown as { __tamdanWorker?: NodeJS.Timeout; __tamdanWork?: { busy: boolean; at: number; subscriptionsAt: number } };

/**
 * Sends what is due: messages, webhooks, payment checks and, once an hour, subscription notices, leftover files and old sign-ins.
 * Several processes may do this at once: deliveries are claimed with row locks.
 */
export async function runDueWork({ all = false }: { all?: boolean } = {}): Promise<boolean> {
  const w = (g.__tamdanWork ??= { busy: false, at: 0, subscriptionsAt: 0 });
  if (w.busy || (!all && Date.now() - w.at < EVERY_MS - 1000)) return true;
  w.busy = true;
  w.at = Date.now();
  try {
    await sendQueuedMail();
    await deliverAll();
    await deliverWebhooks();
    await checkWaitingPayments();
    if (all || Date.now() - w.subscriptionsAt >= SUBSCRIPTIONS_EVERY_MS) {
      w.subscriptionsAt = Date.now();
      await runSubscriptionTicks();
      await sweepFiles();
      await tidySignIns();
      await tidyMail();
      await tidyFeedback();
      await tidyTelegramLinks();
    }
    return true;
  } catch (e) {
    console.error("[worker] run failed:", (e as Error)?.name);
    return false;
  } finally {
    w.busy = false;
  }
}

/**
 * One timer per server process. Serverless hosting has no such process: there the work runs after
 * people's actions (see action.ts) and from the host's scheduler (/api/cron). Set
 * TAMDAN_MESSAGE_WORKER=0 to switch the timer off elsewhere.
 */
export function startMessageWorker() {
  if (g.__tamdanWorker) return;
  g.__tamdanWorker = setInterval(() => void runDueWork(), EVERY_MS);
  g.__tamdanWorker.unref?.();
}
