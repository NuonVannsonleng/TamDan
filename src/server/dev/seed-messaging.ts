// SYNTHETIC DEMO DATA (local development and tests only): one message with every kind of result.
//
// Phone numbers are invented. Two end in digits that make the simulated provider fail (see
// messaging-core.ts), so a refused and a delayed delivery are visible. Nobody could confirm such a
// number with a code, so the choices are written directly, each by its own account. Demo login
// addresses are not changed. Don't call it inside a transaction. Running it again changes nothing.
import { one } from "../db";
import { ctxTx, type WorkspaceCtx } from "../access/context";
import { sendBroadcast } from "../services/messaging";
import { deliverDue } from "../services/messaging-core";

export interface SeedMessagingIds {
  /** All of one institution, with the messaging module on. */
  director: WorkspaceCtx;
  librarian: WorkspaceCtx;
  registrar: WorkspaceCtx;
  services: WorkspaceCtx;
}

export async function seedMessaging(ids: SeedMessagingIds): Promise<void> {
  const { director } = ids;
  if (await ctxTx(director, (tx) => one(tx, "select 1 from message_batches where kind='broadcast' limit 1"))) return;
  const optIn = (who: WorkspaceCtx, phone: string) =>
    ctxTx(who, async (tx) => {
      await tx.query(
        `insert into contact_preferences (institution_id, user_id, message_enabled, message_address, message_verified_at) values ($1,$2,true,$3,now())
         on conflict (institution_id, user_id) do update set message_enabled=true, message_address=$3, message_verified_at=now(), updated_at=now()`,
        [who.institution.id, who.user.id, phone],
      );
      await tx.query("insert into contact_consent_events (institution_id, user_id, channel, action) values ($1,$2,'message','opted_in')", [who.institution.id, who.user.id]);
    });
  await optIn(ids.librarian, "+85500000100"); // arrives
  await optIn(ids.registrar, "+85500000001"); // refused
  await optIn(ids.services, "+85500000002"); // unavailable at first, tried again automatically
  await sendBroadcast(director, {
    channels: ["email", "message"],
    audience: { campusIds: [], sectionIds: [], roles: ["librarian", "registrar", "services_officer", "hr_officer", "finance_officer"] },
    subject: "Staff meeting moved to 15:00",
    body: "Today's staff meeting starts at 15:00 instead of 14:00. The room stays the same.",
    requestKey: "demo-staff-meeting",
  });
  await deliverDue({ institutionId: director.institution.id, limit: 500 });
}
