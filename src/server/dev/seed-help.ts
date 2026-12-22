// SYNTHETIC DEMO DATA (local development and tests only): help topics and requests.
//
// Goes through the regular services, so numbers, access rules, history and notices are real. Don't
// call it inside a transaction: every service opens its own. Running it again changes nothing.
import { one, systemQuery } from "../db";
import { ctxTx, loadWorkspaceCtx, type WorkspaceCtx } from "../access/context";
import { addReply, addTopicAgent, assignRequest, createRequest, createTopic, setRequestStatus } from "../services/help";

export interface SeedHelpIds {
  /** All of one institution, with the help module on. */
  owner: WorkspaceCtx;
  services: WorkspaceCtx;
  registrar: WorkspaceCtx;
  librarian: WorkspaceCtx;
  /** Optional: with these, a learner and a guardian have requests too. */
  student?: WorkspaceCtx;
  guardian?: WorkspaceCtx;
}

/** Contexts are snapshots; read this one again after its person became an agent. */
async function fresh(ctx: WorkspaceCtx): Promise<WorkspaceCtx> {
  const [u] = await systemQuery<{ id: string; email: string; display_name: string; email_verified_at: Date | null }>("select id, email, display_name, email_verified_at from users where id=$1", [ctx.user.id]);
  return (await loadWorkspaceCtx(u, ctx.institution.slug, { today: ctx.today }))!;
}

export async function seedHelp(ids: SeedHelpIds): Promise<void> {
  const { owner } = ids;
  if (await ctxTx(owner, (tx) => one(tx, "select 1 from help_topics limit 1"))) return;
  const topic = async (name: string, description: string, sort: number, agent: WorkspaceCtx, confidential = false) => {
    const t = await createTopic(owner, { name, description, sort, confidential });
    await addTopicAgent(owner, { topicId: t.id, personId: agent.personId });
    return t.id;
  };
  const records = await topic("Records and documents", "Letters, copies of records and corrections.", 1, ids.registrar);
  const building = await topic("Rooms and equipment", "Something is broken, missing or needs repair.", 2, ids.services);
  // Only the registrar and the person asking can open these: neither the owner nor the services officer.
  const personal = await topic("Personal matters", "Something private that you want only the named person to read.", 3, ids.registrar, true);

  const ask = (who: WorkspaceCtx, topicId: string, key: string, subject: string, body: string, more: object = {}) => createRequest(who, { topicId, subject, body, requestKey: `demo-help-${key}`, ...more });

  const printer = await ask(ids.librarian, building, "printer", "The library printer doesn't switch on", "It worked yesterday. The power light stays off, also in another socket.", { urgent: true });
  await assignRequest(ids.services, { requestId: printer.id, personId: ids.services.personId, version: 1 });
  await addReply(ids.services, { requestId: printer.id, body: "Thank you. I will look at it this afternoon.", nextStatus: "in_progress", version: 2, requestKey: "demo-help-printer-reply" });
  await addReply(ids.services, { requestId: printer.id, internal: true, body: "A spare power cable is in the store room.", requestKey: "demo-help-printer-note" });

  await ask(ids.registrar, building, "chairs", "Two chairs are missing in the office", "We need them before the meetings next week.");

  const shelf = await ask(ids.librarian, building, "shelf", "A shelf is loose", "The second shelf by the window moves when you touch it.");
  await setRequestStatus(ids.services, { requestId: shelf.id, status: "resolved", version: 1 });

  await ask(ids.librarian, personal, "private", "A private question", "Could we talk about a personal matter this week?");
  if (ids.student) {
    const card = await ask(ids.student, records, "card", "My name is spelled wrong on a list", "One letter is missing in the class list.");
    await addReply(await fresh(ids.registrar), { requestId: card.id, body: "Which list do you mean? Please tell us where you saw it.", nextStatus: "waiting", version: 1, requestKey: "demo-help-card-reply" });
  }
  if (ids.guardian)
    await ask(ids.guardian, records, "letter", "A letter confirming enrollment", "I need a letter that says my child attends this school.", { aboutPersonId: ids.guardian.guardianOf[0]?.studentPersonId ?? "" });
}
