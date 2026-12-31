// SYNTHETIC DEMO DATA (local development and tests only): integrations.
//
// Nothing here opens anything: the API key is revoked before the seed ends, and nobody ever sees the
// teacher's calendar address or the signing secret. The endpoint uses a reserved name (.example) that
// can't exist, and every delivery is simulated. The events repeat things that already happened in the
// demo institution, so their ids are real. Don't call it inside a transaction. Running it again
// changes nothing.
import { randomUUID } from "node:crypto";
import { many, one } from "../db";
import { ctxTx, type WorkspaceCtx } from "../access/context";
import { addDays } from "@/lib/dates";
import { webhookEventFor } from "@/lib/integrations";
import { createFeed } from "../services/calendar-feed";
import { createApiKey, createEndpoint, revokeApiKey, sendTestEvent } from "../services/integrations";
import { deliverWebhooks, MAX_ATTEMPTS } from "../services/webhooks-core";
import { simulatedSender, type WebhookSender } from "../services/webhook-sender";

export interface SeedIntegrationsIds {
  /** Both of one institution, with the integrations module on. */
  owner: WorkspaceCtx;
  teacher: WorkspaceCtx;
}

export async function seedIntegrations({ owner, teacher }: SeedIntegrationsIds): Promise<void> {
  if (await ctxTx(owner, (tx) => one(tx, "select 1 from api_keys limit 1"))) return;
  const inst = owner.institution.id;
  const key = await createApiKey(owner, { requestKey: randomUUID(), name: "Old website (example)", scopes: ["students", "classes"], expiresOn: addDays(owner.today, 90) });
  await revokeApiKey(owner, key.id);
  await createFeed(teacher, { requestKey: randomUUID() });

  const eventTypes = ["student.created", "enrollment.created", "attendance.submitted"];
  const endpoint = await createEndpoint(owner, { requestKey: randomUUID(), name: "Parent app (example)", url: "https://parent-app.example/tamdan", eventTypes });

  // One delivery that failed every time …
  await sendTestEvent(owner, { endpointId: endpoint.id, requestKey: randomUUID() });
  const failing: WebhookSender = { simulated: true, send: async () => ({ outcome: "temporary", reason: "simulated_failure" }) };
  for (let i = 0; i < MAX_ATTEMPTS; i++) await deliverWebhooks({ institutionId: inst, sender: failing, now: new Date(Date.now() + 1000 + i * 24 * 3600_000) });

  // … and one that arrived for each kind of event that has already happened here.
  await ctxTx(owner, async (tx) => {
    const past = await many<{ action: string; target_id: string | null; details: Record<string, unknown> }>(
      tx,
      "select distinct on (action) action, target_id, details from audit_events where action = any($1) order by action, created_at desc",
      [eventTypes],
    );
    for (const p of past) {
      const ev = webhookEventFor(p.action, p.target_id, p.details)!;
      const e = await one<{ id: string }>(tx, "insert into webhook_events (institution_id, type, data) values ($1,$2,$3) returning id", [inst, ev.type, JSON.stringify(ev.data)]);
      await tx.query("insert into webhook_deliveries (institution_id, event_id, endpoint_id) values ($1,$2,$3)", [inst, e!.id, endpoint.id]);
    }
  });
  await deliverWebhooks({ institutionId: inst, sender: simulatedSender });
}
