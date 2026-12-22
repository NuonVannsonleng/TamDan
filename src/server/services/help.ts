// Help requests: a person asks, the people responsible answer, and the conversation is kept.
//
// Who can read a request:
//  - the person who wrote it, without internal staff notes;
//  - the agents named in its topic (ctx.helpTopicIds);
//  - holders of help.manage in its campus, unless the topic is confidential.
// Nobody else, the owner included, can see that a confidential request exists: queries apply the rule
// themselves, request activity is written to help_request_events and never to the institution's audit
// log (which names the person who acted), and notices carry the request number only.
import { randomInt } from "node:crypto";
import { z } from "zod";
import { many, one, type Queryable } from "../db";
import { conflict, forbidden, invalid, isUniqueViolation, notFound, zodFields } from "../errors";
import { assertCan, assertModule, can, campusScope, ctxTx, type WorkspaceCtx } from "../access/context";
import { rateLimit } from "../auth/rate-limit";
import { ROLES, ROLE_PERMISSIONS } from "@/lib/permissions";
import { audit } from "./audit";
import { notifyUsers } from "./messaging-core";
import { findServicePeople, servicePerson, type ServicePerson } from "./service-people";

export const HELP_STATUSES = ["open", "in_progress", "waiting", "resolved"] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number];
export const HELP_PAGE = 50;
export const SUBJECT_MAX = 120;
export const BODY_MAX = 4000;

const uuid = z.string().uuid();
const isUuid = (v: unknown): v is string => uuid.safeParse(v).success;
const flag = z.preprocess((v) => v === true || v === "on" || v === "true" || v === "1", z.boolean());
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "v.required")
    .max(max, "help.error.tooLong")
    .transform((v) => v.normalize("NFC"));
const emptyToNull = z
  .union([z.literal(""), uuid])
  .nullish()
  .transform((v) => v || null);
const requestKey = z.string().min(8).max(100);
const version = z.coerce.number().int().positive();

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(zodFields(r.error.issues));
  return r.data;
}

// ───────────── Access rules in SQL ─────────────

/** $1 to $4 of every request query. */
const viewer = (ctx: WorkspaceCtx): unknown[] => [ctx.user.id, ctx.helpTopicIds, can(ctx, "help.manage"), ctx.scope.get("help.manage") ?? null];
/** The viewer answers this request. Nobody is staff on their own request: they would see notes about it. */
const AS_STAFF = `(r.requester_user_id <> $1 and (r.topic_id = any($2::uuid[])
   or ($3::boolean and not t.confidential and ($4::uuid[] is null or r.campus_id = any($4::uuid[])))))`;

const HELP_ROLES = ROLES.filter((r) => ROLE_PERMISSIONS[r].includes("help.manage"));
const MANAGES = (m: string, campus: string) =>
  `exists (select 1 from role_grants g where g.membership_id=${m}.id and g.revoked_at is null and g.role in (${HELP_ROLES.map((r) => `'${r}'`).join(",")}) and (g.campus_id is null or g.campus_id=${campus}))`;
const EMPLOYED = (person: string, today: string) => `exists (select 1 from employee_profiles ep where ep.person_id=${person} and (ep.status='active' or ep.end_date >= ${today}::date))`;
const AGENT = (person: string, topic: string) => `exists (select 1 from help_topic_agents a where a.person_id=${person} and a.topic_id=${topic})`;

/** The assigned person can still open request `r` of topic `t`. Otherwise it counts as unassigned. */
const assigneeCurrent = (today: string) =>
  `(r.assigned_person_id is not null and ${EMPLOYED("r.assigned_person_id", today)} and exists (select 1 from memberships m where m.person_id=r.assigned_person_id and m.status='active'
     and m.user_id <> r.requester_user_id and (${AGENT("m.person_id", "r.topic_id")} or (not t.confidential and ${MANAGES("m", "r.campus_id")}))))`;

interface DeskPerson {
  user_id: string;
  person_id: string;
  name: string;
  employee: boolean;
  agent: boolean;
  manager: boolean;
}

/** Everyone who can answer a request in this topic and campus today, except the requester. */
async function deskPeople(tx: Queryable, ctx: WorkspaceCtx, topicId: string, campusId: string, requesterUserId: string): Promise<DeskPerson[]> {
  return many<DeskPerson>(
    tx,
    `select * from (
       select m.user_id, m.person_id, p.display_name as name, ${EMPLOYED("m.person_id", "$3")} as employee,
              (${EMPLOYED("m.person_id", "$3")} and ${AGENT("m.person_id", "t.id")}) as agent,
              (not t.confidential and ${MANAGES("m", "$2::uuid")}
                 and (${EMPLOYED("m.person_id", "$3")} or not exists (select 1 from employee_profiles ep where ep.person_id=m.person_id))) as manager
         from memberships m join people p on p.id=m.person_id join help_topics t on t.id=$1
        where m.status='active' and m.user_id <> $4) x
      where x.agent or x.manager order by x.agent desc, lower(x.name)`,
    [topicId, campusId, ctx.today, requesterUserId],
  );
}

// ───────────── Topics ─────────────

export interface TopicChoice {
  id: string;
  name: string;
  description: string | null;
  confidential: boolean;
  /** Named agents other than the person asking. */
  agents: string[];
}

/** Topics the caller can write to. A confidential topic nobody else can read is left out. */
export async function listTopicChoices(ctx: WorkspaceCtx): Promise<TopicChoice[]> {
  assertModule(ctx, "help");
  const rows = await ctxTx(ctx, (tx) =>
    many<TopicChoice>(
      tx,
      `select t.id, t.name, t.description, t.confidential,
              coalesce((select array_agg(p.display_name order by lower(p.display_name)) from help_topic_agents a join people p on p.id=a.person_id
                          join memberships m on m.person_id=a.person_id and m.status='active'
                         where a.topic_id=t.id and m.user_id <> $1 and ${EMPLOYED("a.person_id", "$2")}), '{}') as agents
         from help_topics t where t.archived_at is null order by t.sort, lower(t.name)`,
      [ctx.user.id, ctx.today],
    ),
  );
  return rows.filter((t) => !t.confidential || t.agents.length > 0);
}

/** The learners a guardian may name in a request. */
export async function linkedLearners(ctx: WorkspaceCtx): Promise<{ id: string; name: string }[]> {
  assertModule(ctx, "help");
  const ids = ctx.guardianOf.map((g) => g.studentPersonId);
  return ids.length ? ctxTx(ctx, (tx) => many(tx, "select id, display_name as name from people where id = any($1::uuid[]) order by lower(display_name)", [ids])) : [];
}

export interface TopicAgent {
  person_id: string;
  name: string;
  added_at: string;
  added_by: string | null;
  /** Current employee with an active account; others can't open anything. */
  has_access: boolean;
}
export interface Topic {
  id: string;
  name: string;
  description: string | null;
  confidential: boolean;
  sort: number;
  archived_at: Date | null;
  agents: TopicAgent[];
}

/** Topics belong to the whole institution, so a campus-limited grant can't change them. */
export const canManageTopics = (ctx: WorkspaceCtx) => can(ctx, "help.manage") && ctx.scope.get("help.manage") === null;

/** Agents may see who else reads their topics. */
export const canSeeTopics = (ctx: WorkspaceCtx) => canManageTopics(ctx) || ctx.helpTopicIds.length > 0;

function assertTopics(ctx: WorkspaceCtx) {
  assertModule(ctx, "help");
  assertCan(ctx, "help.manage");
  if (campusScope(ctx, "help.manage") !== null) throw forbidden("help.error.wholeInstitution");
}

/**
 * Topics with their agents: all of them for topic managers, otherwise the ones the caller answers.
 * Never says how many requests a topic has, because that would reveal confidential ones.
 */
export async function listTopics(ctx: WorkspaceCtx): Promise<Topic[]> {
  assertModule(ctx, "help");
  if (!canSeeTopics(ctx)) throw forbidden();
  const all = canManageTopics(ctx);
  return ctxTx(ctx, (tx) =>
    many<Topic>(
      tx,
      `select t.id, t.name, t.description, t.confidential, t.sort, t.archived_at,
              coalesce((select json_agg(json_build_object('person_id', a.person_id, 'name', p.display_name, 'added_at', a.added_at, 'added_by', u.display_name,
                                 'has_access', ${EMPLOYED("a.person_id", "$3")} and exists (select 1 from memberships m where m.person_id=a.person_id and m.status='active')) order by lower(p.display_name))
                          from help_topic_agents a join people p on p.id=a.person_id left join users u on u.id=a.added_by where a.topic_id=t.id), '[]') as agents
         from help_topics t where ($1::boolean or t.id = any($2::uuid[])) order by t.archived_at nulls first, t.sort, lower(t.name)`,
      [all, ctx.helpTopicIds, ctx.today],
    ),
  );
}

const topicSchema = z.object({
  name: text(80),
  description: z
    .string()
    .trim()
    .max(300, "help.error.tooLong")
    .optional()
    .transform((v) => (v ? v.normalize("NFC") : null)),
  sort: z.coerce.number().int().min(0).max(999).default(0),
  confidential: flag,
});

const nameTaken = (e: unknown) => (isUniqueViolation(e, "help_topics_name_uq") ? invalid({ name: "help.error.nameTaken" }) : e);

export async function createTopic(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string }> {
  assertTopics(ctx);
  const d = parse(topicSchema, input);
  try {
    return await ctxTx(ctx, async (tx) => {
      const t = await one<{ id: string }>(tx, "insert into help_topics (institution_id, name, description, confidential, sort, created_by) values ($1,$2,$3,$4,$5,$6) returning id", [
        ctx.institution.id,
        d.name,
        d.description,
        d.confidential,
        d.sort,
        ctx.user.id,
      ]);
      await audit(tx, ctx.institution.id, "help.topic_created", "help_topic", t!.id, { confidential: d.confidential });
      return { id: t!.id };
    });
  } catch (e) {
    throw nameTaken(e);
  }
}

async function lockTopic(tx: Queryable, topicId: string) {
  const t = isUuid(topicId) ? await one<{ id: string; confidential: boolean; archived_at: Date | null }>(tx, "select id, confidential, archived_at from help_topics where id=$1 for update", [topicId]) : null;
  if (!t) throw notFound();
  return t;
}

/**
 * A confidential topic stays confidential. It is refused whether or not the topic has requests:
 * a refusal that depended on them would tell managers that someone has written.
 */
export async function updateTopic(ctx: WorkspaceCtx, topicId: string, input: unknown): Promise<void> {
  assertTopics(ctx);
  const d = parse(topicSchema, input);
  try {
    await ctxTx(ctx, async (tx) => {
      const t = await lockTopic(tx, topicId);
      if (t.confidential && !d.confidential) throw conflict("help.error.staysConfidential");
      if (!t.confidential && d.confidential && !(await currentAgents(tx, ctx, t.id)).length) throw conflict("help.error.needsAgent");
      await tx.query("update help_topics set name=$2, description=$3, sort=$4, confidential=$5 where id=$1", [t.id, d.name, d.description, d.sort, d.confidential]);
      if (t.confidential !== d.confidential) await releaseAssignments(tx, ctx, t.id);
      await audit(tx, ctx.institution.id, "help.topic_updated", "help_topic", t.id, { confidential: d.confidential });
    });
  } catch (e) {
    throw nameTaken(e);
  }
}

/** Archived topics take no new requests; the people who answer them can still finish existing ones. */
export async function setTopicArchived(ctx: WorkspaceCtx, topicId: string, archived: boolean): Promise<void> {
  assertTopics(ctx);
  try {
    await ctxTx(ctx, async (tx) => {
      const t = await lockTopic(tx, topicId);
      if (!!t.archived_at === archived) return;
      await tx.query("update help_topics set archived_at=case when $2::boolean then now() end where id=$1", [t.id, archived]);
      await audit(tx, ctx.institution.id, archived ? "help.topic_archived" : "help.topic_restored", "help_topic", t.id, {});
    });
  } catch (e) {
    throw nameTaken(e);
  }
}

/** Agents who can open the topic's requests today. */
async function currentAgents(tx: Queryable, ctx: WorkspaceCtx, topicId: string) {
  return many<{ user_id: string; person_id: string }>(
    tx,
    `select m.user_id, m.person_id from help_topic_agents a join memberships m on m.person_id=a.person_id and m.status='active' where a.topic_id=$1 and ${EMPLOYED("a.person_id", "$2")}`,
    [topicId, ctx.today],
  );
}

/** Requests assigned to someone who can no longer open them become unassigned. */
async function releaseAssignments(tx: Queryable, ctx: WorkspaceCtx, topicId: string) {
  const rows = await many<{ id: string; assigned_person_id: string }>(
    tx,
    `select r.id, r.assigned_person_id from help_requests r join help_topics t on t.id=r.topic_id
      where r.topic_id=$1 and r.assigned_person_id is not null and not ${assigneeCurrent("$2")} order by r.id for update of r`,
    [topicId, ctx.today],
  );
  for (const r of rows) {
    await tx.query("update help_requests set assigned_person_id=null, version=version+1, updated_at=clock_timestamp() where id=$1", [r.id]);
    await event(tx, ctx, r.id, "assigned", r.assigned_person_id, null);
  }
}

/** The other agents of a confidential topic learn at once that the group of readers changed. */
async function tellAgents(tx: Queryable, ctx: WorkspaceCtx, topicId: string, others: { user_id: string }[], change: string) {
  await notifyUsers(tx, ctx, {
    userIds: others.map((o) => o.user_id).filter((u) => u !== ctx.user.id),
    template: "help.notify.agents",
    params: {},
    linkPath: "/help/topics",
    dedupeKey: `help-agents-${topicId}-${change}`,
  });
}

/** Employees who may be named as an agent: name, number and job title only. */
export async function findAgents(ctx: WorkspaceCtx, q: string): Promise<Pick<ServicePerson, "person_id" | "display_name" | "local_name" | "number" | "detail">[]> {
  assertTopics(ctx);
  const rows = await findServicePeople(ctx, "help.manage", q, ["employee"]);
  return rows.map(({ person_id, display_name, local_name, number, detail }) => ({ person_id, display_name, local_name, number, detail }));
}

/** Name a current employee as an agent. They can read the topic's requests, earlier ones included. */
export async function addTopicAgent(ctx: WorkspaceCtx, input: unknown): Promise<{ added: boolean }> {
  assertTopics(ctx);
  const d = parse(z.object({ topicId: uuid, personId: z.string().uuid("help.error.choosePerson") }), input);
  return ctxTx(ctx, async (tx) => {
    const t = await lockTopic(tx, d.topicId);
    const p = await servicePerson(tx, ctx, "help.manage", d.personId, ["employee"]);
    if (!p.user_id) throw invalid({ personId: "help.error.noAccount" });
    const others = await currentAgents(tx, ctx, t.id);
    const row = await one<{ at: string }>(
      tx,
      "insert into help_topic_agents (institution_id, topic_id, person_id, added_by) values ($1,$2,$3,$4) on conflict do nothing returning extract(epoch from added_at)::text as at",
      [ctx.institution.id, t.id, p.person_id, ctx.user.id],
    );
    if (!row) return { added: false };
    await audit(tx, ctx.institution.id, "help.agent_added", "help_topic", t.id, { personId: p.person_id, confidential: t.confidential, self: p.person_id === ctx.personId });
    if (t.confidential) await tellAgents(tx, ctx, t.id, others, `${p.person_id}-added-${row.at}`);
    return { added: true };
  });
}

export async function removeTopicAgent(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertTopics(ctx);
  const d = parse(z.object({ topicId: uuid, personId: uuid }), input);
  await ctxTx(ctx, async (tx) => {
    const t = await lockTopic(tx, d.topicId);
    const agents = await currentAgents(tx, ctx, t.id);
    // Someone must be able to read what people wrote in confidence.
    if (t.confidential && agents.length === 1 && agents[0].person_id === d.personId) throw conflict("help.error.lastAgent");
    const row = await one<{ at: string }>(tx, "delete from help_topic_agents where topic_id=$1 and person_id=$2 returning extract(epoch from added_at)::text as at", [t.id, d.personId]);
    if (!row) return;
    await releaseAssignments(tx, ctx, t.id);
    await audit(tx, ctx.institution.id, "help.agent_removed", "help_topic", t.id, { personId: d.personId, confidential: t.confidential, self: d.personId === ctx.personId });
    if (t.confidential) await tellAgents(tx, ctx, t.id, agents, `${d.personId}-removed-${row.at}`);
  });
}

// ───────────── Asking ─────────────

const createSchema = z.object({
  topicId: z.string().uuid("help.error.chooseTopic"),
  subject: text(SUBJECT_MAX),
  body: text(BODY_MAX),
  urgent: flag,
  aboutPersonId: emptyToNull,
  requestKey,
});

export type HelpEventKind = "created" | "status" | "assigned" | "topic" | "urgent";
async function event(tx: Queryable, ctx: WorkspaceCtx, requestId: string, kind: HelpEventKind, oldValue: string | null, newValue: string | null) {
  await tx.query("insert into help_request_events (institution_id, request_id, kind, old_value, new_value, by_user_id) values ($1,$2,$3,$4,$5,$6)", [
    ctx.institution.id,
    requestId,
    kind,
    oldValue,
    newValue,
    ctx.user.id,
  ]);
}

/** The campus whose help staff answer: the learner's, the employee's, a linked learner's or the main one. */
async function requesterCampus(tx: Queryable, ctx: WorkspaceCtx, aboutPersonId: string | null): Promise<string> {
  const c = await one<{ id: string }>(
    tx,
    `select coalesce(
       (select campus_id from student_profiles where person_id=$1),
       (select campus_id from student_profiles where person_id=$2 and $3::boolean),
       (select ec.campus_id from employee_campuses ec join campuses c on c.id=ec.campus_id where ec.person_id=$2 and $4::boolean order by c.is_default desc, c.name limit 1),
       (select campus_id from student_profiles where person_id = any($5::uuid[]) order by student_number limit 1),
       (select id from campuses order by is_default desc, name limit 1)) as id`,
    [aboutPersonId, ctx.personId, ctx.isStudent, ctx.isEmployee, ctx.guardianOf.map((g) => g.studentPersonId)],
  );
  return c!.id;
}

interface RequestRef {
  id: string;
  number: string;
  topic_id: string;
  campus_id: string;
  assigned_person_id: string | null;
  requester_user_id: string;
}

/** Tell the assigned person, or else the topic's agents, or else the people who manage help requests. */
async function notifyDesk(tx: Queryable, ctx: WorkspaceCtx, r: RequestRef, template: string, dedupeKey: string) {
  const people = await deskPeople(tx, ctx, r.topic_id, r.campus_id, r.requester_user_id);
  const assigned = people.filter((p) => p.employee && p.person_id === r.assigned_person_id);
  const agents = people.filter((p) => p.agent);
  const to = assigned.length ? assigned : agents.length ? agents : people;
  await notifyUsers(tx, ctx, { userIds: to.map((p) => p.user_id).filter((u) => u !== ctx.user.id), template, params: { number: r.number }, linkPath: `/help/${r.id}`, dedupeKey });
}

async function notifyRequester(tx: Queryable, ctx: WorkspaceCtx, r: RequestRef, template: string, dedupeKey: string) {
  await notifyUsers(tx, ctx, { userIds: [r.requester_user_id], template, params: { number: r.number }, linkPath: `/help/${r.id}`, dedupeKey });
}

/** Numbers are random, not counted: a gap in a sequence would show that a request exists that the reader can't see. */
async function newHelpNumber(tx: Queryable): Promise<string> {
  for (;;) {
    const n = `HELP-${randomInt(100_000, 1_000_000)}`;
    if (!(await one(tx, "select 1 from help_requests where number=$1", [n]))) return n;
  }
}

/** Run again once when two identical submissions meet: the second one then finds the first. */
async function replaySafe<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e, "request_key")) return fn();
    throw e;
  }
}

export async function createRequest(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; number: string; replayed: boolean }> {
  assertModule(ctx, "help");
  const d = parse(createSchema, input);
  if (d.aboutPersonId && !ctx.guardianOf.some((g) => g.studentPersonId === d.aboutPersonId)) throw invalid({ aboutPersonId: "v.invalid" });
  await rateLimit(`help-create:${ctx.institution.id}:${ctx.user.id}`, 30, 3600);
  return replaySafe(() =>
    ctxTx(ctx, async (tx) => {
      const prior = await one<{ id: string; number: string; same: boolean }>(
        tx,
        `select r.id, r.number, (r.requester_user_id=$2 and r.subject=$3 and r.about_person_id is not distinct from $4::uuid and m.body=$5 and e.new_value=$6 and (e.old_value is not null)=$7::boolean) as same
           from help_requests r join help_messages m on m.request_id=r.id and m.request_key=r.request_key
           join help_request_events e on e.request_id=r.id and e.kind='created' where r.request_key=$1`,
        [d.requestKey, ctx.user.id, d.subject, d.aboutPersonId, d.body, d.topicId, d.urgent],
      );
      if (prior && !prior.same) throw conflict("help.error.keyReused");
      if (prior) return { id: prior.id, number: prior.number, replayed: true };

      const topic = await one<{ id: string; confidential: boolean }>(tx, "select id, confidential from help_topics where id=$1 and archived_at is null for share", [d.topicId]);
      if (!topic) throw invalid({ topicId: "help.error.chooseTopic" });
      const campusId = await requesterCampus(tx, ctx, d.aboutPersonId);
      if (topic.confidential && !(await deskPeople(tx, ctx, topic.id, campusId, ctx.user.id)).length) throw invalid({ topicId: "help.error.noReader" });
      const number = await newHelpNumber(tx);
      const r = (await one<RequestRef>(
        tx,
        `insert into help_requests (institution_id, number, topic_id, campus_id, requester_user_id, requester_person_id, about_person_id, subject, urgent, request_key)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id, number, topic_id, campus_id, assigned_person_id, requester_user_id`,
        [ctx.institution.id, number, topic.id, campusId, ctx.user.id, ctx.personId, d.aboutPersonId, d.subject, d.urgent, d.requestKey],
      ))!;
      await tx.query("insert into help_messages (institution_id, request_id, author_user_id, from_staff, body, request_key) values ($1,$2,$3,false,$4,$5)", [ctx.institution.id, r.id, ctx.user.id, d.body, d.requestKey]);
      await event(tx, ctx, r.id, "created", d.urgent ? "urgent" : null, topic.id);
      await notifyDesk(tx, ctx, r, "help.notify.created", `help-created-${r.id}`);
      return { id: r.id, number: r.number, replayed: false };
    }),
  );
}

export interface MyRequest {
  id: string;
  number: string;
  topic_name: string;
  confidential: boolean;
  subject: string;
  status: HelpStatus;
  urgent: boolean;
  last_at: Date;
  /** The newest message is from staff. */
  answered: boolean;
}

const pageNo = (p: unknown) => Math.min(10_000, Math.max(1, Math.floor(Number(p)) || 1));

/** The caller's own requests, unfinished first. */
export async function listMyRequests(ctx: WorkspaceCtx, f: { page?: number } = {}): Promise<{ rows: MyRequest[]; total: number; page: number; pageSize: number }> {
  assertModule(ctx, "help");
  const page = pageNo(f.page);
  return ctxTx(ctx, async (tx) => {
    const total = (await one<{ n: number }>(tx, "select count(*)::int as n from help_requests where requester_user_id=$1", [ctx.user.id]))!.n;
    const rows = await many<MyRequest>(
      tx,
      `select r.id, r.number, t.name as topic_name, t.confidential, r.subject, r.status, r.urgent, l.created_at as last_at, l.from_staff as answered
         from help_requests r join help_topics t on t.id=r.topic_id
         join lateral (select created_at, from_staff from help_messages m where m.request_id=r.id and not m.internal order by created_at desc limit 1) l on true
        where r.requester_user_id=$1 order by (r.status='resolved'), l.created_at desc limit $2 offset $3`,
      [ctx.user.id, HELP_PAGE, (page - 1) * HELP_PAGE],
    );
    return { rows, total, page, pageSize: HELP_PAGE };
  });
}

// ───────────── The queue ─────────────

export interface QueueFilters {
  topicId?: string;
  /** Default: everything that isn't resolved. */
  status?: string;
  who?: string;
  q?: string;
  page?: number;
}
export interface QueueRow {
  id: string;
  number: string;
  subject: string;
  topic_name: string;
  confidential: boolean;
  status: HelpStatus;
  urgent: boolean;
  created_at: Date;
  requester_name: string;
  assignee_name: string | null;
  /** The newest message is from the requester. */
  needs_answer: boolean;
}

export const canSeeQueue = (ctx: WorkspaceCtx) => can(ctx, "help.manage") || ctx.helpTopicIds.length > 0;

/** Requests the caller answers: open first, urgent first, then oldest. */
export async function listQueue(ctx: WorkspaceCtx, f: QueueFilters = {}): Promise<{ rows: QueueRow[]; total: number; page: number; pageSize: number; topics: { id: string; name: string }[] }> {
  assertModule(ctx, "help");
  if (!canSeeQueue(ctx)) throw forbidden();
  const page = pageNo(f.page);
  const status = f.status === "all" || HELP_STATUSES.includes(f.status as HelpStatus) ? f.status : null;
  const topicId = isUuid(f.topicId) ? f.topicId : null;
  const who = f.who === "mine" || f.who === "unassigned" ? f.who : null;
  const term = (f.q ?? "").trim().slice(0, 80).normalize("NFC");
  const like = term ? `%${term.replace(/[\\%_]/g, "\\$&")}%` : null;
  const params = [...viewer(ctx), ctx.today, status, topicId, who, ctx.personId, like];
  const from = `from help_requests r join help_topics t on t.id=r.topic_id
     where ${AS_STAFF}
       and $5::date is not null
       and case when $6::text is null then r.status <> 'resolved' when $6 = 'all' then true else r.status = $6 end
       and ($7::uuid is null or r.topic_id=$7)
       and case $8::text when 'mine' then coalesce(r.assigned_person_id=$9::uuid, false) when 'unassigned' then not ${assigneeCurrent("$5")} else true end
       and ($10::text is null or r.number ilike $10 or r.subject ilike $10)`;
  return ctxTx(ctx, async (tx) => {
    const total = (await one<{ n: number }>(tx, `select count(*)::int as n ${from}`, params))!.n;
    const rows = await many<QueueRow>(
      tx,
      `select r.id, r.number, r.subject, t.name as topic_name, t.confidential, r.status, r.urgent, r.created_at,
              (select display_name from people where id=r.requester_person_id) as requester_name,
              case when ${assigneeCurrent("$5")} then (select display_name from people where id=r.assigned_person_id) end as assignee_name,
              not (select m.from_staff from help_messages m where m.request_id=r.id and not m.internal order by m.created_at desc limit 1) as needs_answer
         ${from}
        order by array_position(array['open','in_progress','waiting','resolved'], r.status), r.urgent desc, r.created_at limit ${HELP_PAGE} offset $11`,
      [...params, (page - 1) * HELP_PAGE],
    );
    const topics = await many<{ id: string; name: string }>(tx, "select id, name from help_topics where id = any($1::uuid[]) or ($2::boolean and not confidential) order by archived_at nulls first, sort, lower(name)", [
      ctx.helpTopicIds,
      can(ctx, "help.manage"),
    ]);
    return { rows, total, page, pageSize: HELP_PAGE, topics };
  });
}

// ───────────── One request ─────────────

type LoadedRequest = RequestRef & { subject: string; status: HelpStatus; urgent: boolean; version: number; confidential: boolean; staff: boolean };

/** The request as the caller may use it, or "not found". */
async function loadRequest(tx: Queryable, ctx: WorkspaceCtx, requestId: string, lock: boolean): Promise<LoadedRequest> {
  const r = isUuid(requestId)
    ? await one<LoadedRequest>(
        tx,
        `select r.id, r.number, r.topic_id, r.campus_id, r.assigned_person_id, r.requester_user_id, r.subject, r.status, r.urgent, r.version, t.confidential, ${AS_STAFF} as staff
           from help_requests r join help_topics t on t.id=r.topic_id where r.id=$5 and (r.requester_user_id=$1 or ${AS_STAFF})${lock ? " for update of r" : ""}`,
        [...viewer(ctx), requestId],
      )
    : null;
  if (!r) throw notFound();
  return r;
}

async function loadAsStaff(tx: Queryable, ctx: WorkspaceCtx, requestId: string, expected: number): Promise<LoadedRequest> {
  const r = await loadRequest(tx, ctx, requestId, true);
  if (!r.staff) throw forbidden("help.error.ownRequest");
  if (r.version !== expected) throw conflict("help.error.changed");
  return r;
}

export interface HelpMessage {
  id: string;
  body: string;
  internal: boolean;
  from_staff: boolean;
  author: string;
  mine: boolean;
  created_at: Date;
}
export interface HelpEvent {
  id: string;
  kind: HelpEventKind;
  /** Status codes, or the names of people and topics. */
  old_value: string | null;
  new_value: string | null;
  /** Shown to staff only. */
  by: string | null;
  created_at: Date;
}
export interface HelpRequestView {
  id: string;
  number: string;
  subject: string;
  status: HelpStatus;
  urgent: boolean;
  version: number;
  created_at: Date;
  topic: { id: string; name: string; confidential: boolean };
  about_name: string | null;
  /** True when the caller answers this request; false when they wrote it. */
  staff: boolean;
  messages: HelpMessage[];
  events: HelpEvent[];
  /** Named agents who can read it. For other topics, managers of help requests can too. */
  agents: string[];
  /** Only for staff. */
  desk: {
    requester_name: string;
    campus_name: string;
    assignee: { person_id: string; name: string } | null;
    assignable: { person_id: string; name: string; me: boolean }[];
    /** Empty for a confidential request: it can't leave its topic. */
    moveTo: { id: string; name: string; confidential: boolean }[];
  } | null;
}

export async function getRequest(ctx: WorkspaceCtx, requestId: string): Promise<HelpRequestView> {
  assertModule(ctx, "help");
  return ctxTx(ctx, async (tx) => {
    const r = await loadRequest(tx, ctx, requestId, false);
    const h = (await one<{ created_at: Date; topic_name: string; about_person_id: string | null; about_name: string | null; requester_name: string; campus_name: string }>(
      tx,
      `select r.created_at, t.name as topic_name, r.about_person_id, ap.display_name as about_name, rp.display_name as requester_name, c.name as campus_name
         from help_requests r join help_topics t on t.id=r.topic_id join people rp on rp.id=r.requester_person_id join campuses c on c.id=r.campus_id
         left join people ap on ap.id=r.about_person_id where r.id=$1`,
      [r.id],
    ))!;
    // Internal notes are left out here, not on the page.
    const messages = await many<HelpMessage>(
      tx,
      `select m.id, m.body, m.internal, m.from_staff, u.display_name as author, m.author_user_id=$3 as mine, m.created_at
         from help_messages m join users u on u.id=m.author_user_id where m.request_id=$1 and ($2::boolean or not m.internal) order by m.created_at, m.id`,
      [r.id, r.staff, ctx.user.id],
    );
    const events = await many<HelpEvent>(
      tx,
      `select e.id, e.kind, case e.kind when 'assigned' then op.display_name when 'topic' then ot.name when 'created' then null else e.old_value end as old_value,
              case e.kind when 'assigned' then np.display_name when 'topic' then nt.name when 'created' then nt.name else e.new_value end as new_value,
              case when $2::boolean then u.display_name end as by, e.created_at
         from help_request_events e join users u on u.id=e.by_user_id
         left join people op on e.kind='assigned' and op.id::text=e.old_value left join people np on e.kind='assigned' and np.id::text=e.new_value
         left join help_topics ot on e.kind='topic' and ot.id::text=e.old_value left join help_topics nt on e.kind in ('topic','created') and nt.id::text=e.new_value
        where e.request_id=$1 and ($2::boolean or e.kind in ('created','status','topic')) order by e.created_at, e.id`,
      [r.id, r.staff],
    );
    const people = await deskPeople(tx, ctx, r.topic_id, r.campus_id, r.requester_user_id);
    const assignable = people.filter((p) => p.employee);
    const assignee = assignable.find((p) => p.person_id === r.assigned_person_id);
    return {
      id: r.id,
      number: r.number,
      subject: r.subject,
      status: r.status,
      urgent: r.urgent,
      version: r.version,
      created_at: h.created_at,
      topic: { id: r.topic_id, name: h.topic_name, confidential: r.confidential },
      // A guardian whose link has ended no longer sees the learner's name.
      about_name: r.staff || ctx.guardianOf.some((g) => g.studentPersonId === h.about_person_id) ? h.about_name : null,
      staff: r.staff,
      messages,
      events,
      agents: people.filter((p) => p.agent).map((p) => p.name),
      desk: r.staff
        ? {
            requester_name: h.requester_name,
            campus_name: h.campus_name,
            assignee: assignee ? { person_id: assignee.person_id, name: assignee.name } : null,
            assignable: assignable.map((p) => ({ person_id: p.person_id, name: p.name, me: p.user_id === ctx.user.id })),
            moveTo: r.confidential ? [] : await many(tx, "select id, name, confidential from help_topics where archived_at is null and id <> $1 order by sort, lower(name)", [r.topic_id]),
          }
        : null,
    };
  });
}

const replySchema = z.object({
  requestId: uuid,
  body: text(BODY_MAX),
  internal: flag,
  /** Staff may change the status with the reply; `version` is then required. */
  nextStatus: z
    .union([z.literal(""), z.enum(HELP_STATUSES)])
    .optional()
    .transform((v) => v || null),
  version: version.optional(),
  requestKey,
});

export async function addReply(ctx: WorkspaceCtx, input: unknown): Promise<{ id: string; replayed: boolean }> {
  assertModule(ctx, "help");
  const d = parse(replySchema, input);
  await rateLimit(`help-reply:${ctx.institution.id}:${ctx.user.id}`, 120, 3600);
  return replaySafe(() =>
    ctxTx(ctx, async (tx) => {
      const r = await loadRequest(tx, ctx, d.requestId, true);
      if (!r.staff && (d.internal || d.nextStatus)) throw forbidden();
      if (d.internal && d.nextStatus) throw invalid({ nextStatus: "v.invalid" });
      const prior = await one<{ id: string; same: boolean }>(tx, "select id, (request_id=$2 and author_user_id=$3 and internal=$4::boolean and body=$5) as same from help_messages where request_key=$1", [
        d.requestKey,
        r.id,
        ctx.user.id,
        d.internal,
        d.body,
      ]);
      if (prior && !prior.same) throw conflict("help.error.keyReused");
      if (prior) return { id: prior.id, replayed: true };

      const m = (await one<{ id: string }>(tx, "insert into help_messages (institution_id, request_id, author_user_id, from_staff, internal, body, request_key) values ($1,$2,$3,$4,$5,$6,$7) returning id", [
        ctx.institution.id,
        r.id,
        ctx.user.id,
        r.staff,
        d.internal,
        d.body,
        d.requestKey,
      ]))!;
      // An internal note changes nothing the requester could notice, and tells nobody.
      if (d.internal) return { id: m.id, replayed: false };
      if (r.staff) {
        if (d.nextStatus && d.nextStatus !== r.status) {
          if (d.version !== r.version) throw conflict("help.error.changed");
          await writeStatus(tx, ctx, r, d.nextStatus);
        } else await tx.query("update help_requests set updated_at=clock_timestamp() where id=$1", [r.id]);
        await notifyRequester(tx, ctx, r, "help.notify.answered", `help-message-${m.id}`);
      } else {
        if (r.status === "waiting" || r.status === "resolved") await writeStatus(tx, ctx, r, "open");
        else await tx.query("update help_requests set updated_at=clock_timestamp() where id=$1", [r.id]);
        await notifyDesk(tx, ctx, r, "help.notify.reply", `help-message-${m.id}`);
      }
      return { id: m.id, replayed: false };
    }),
  );
}

async function writeStatus(tx: Queryable, ctx: WorkspaceCtx, r: LoadedRequest, status: HelpStatus) {
  await tx.query("update help_requests set status=$2, version=version+1, updated_at=clock_timestamp(), resolved_at=case when $2='resolved' then clock_timestamp() end where id=$1", [r.id, status]);
  await event(tx, ctx, r.id, "status", r.status, status);
}

const changeSchema = z.object({ requestId: uuid, version });

export async function setRequestStatus(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "help");
  const d = parse(changeSchema.extend({ status: z.enum(HELP_STATUSES) }), input);
  await ctxTx(ctx, async (tx) => {
    const r = await loadAsStaff(tx, ctx, d.requestId, d.version);
    if (r.status === d.status) return;
    await writeStatus(tx, ctx, r, d.status);
    await notifyRequester(tx, ctx, r, "help.notify.status", `help-status-${r.id}-${r.version + 1}`);
  });
}

export async function setRequestUrgent(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "help");
  const d = parse(changeSchema.extend({ urgent: flag }), input);
  await ctxTx(ctx, async (tx) => {
    const r = await loadAsStaff(tx, ctx, d.requestId, d.version);
    if (r.urgent === d.urgent) return;
    await tx.query("update help_requests set urgent=$2, version=version+1, updated_at=clock_timestamp() where id=$1", [r.id, d.urgent]);
    await event(tx, ctx, r.id, "urgent", String(r.urgent), String(d.urgent));
  });
}

/** Give the request to one of the topic's agents or a manager of help requests, or to nobody. */
export async function assignRequest(ctx: WorkspaceCtx, input: unknown): Promise<void> {
  assertModule(ctx, "help");
  const d = parse(changeSchema.extend({ personId: emptyToNull }), input);
  await ctxTx(ctx, async (tx) => {
    const r = await loadAsStaff(tx, ctx, d.requestId, d.version);
    if (r.assigned_person_id === d.personId) return;
    const person = d.personId ? (await deskPeople(tx, ctx, r.topic_id, r.campus_id, r.requester_user_id)).find((p) => p.employee && p.person_id === d.personId) : null;
    if (d.personId && !person) throw invalid({ personId: "help.error.cannotAssign" });
    await tx.query("update help_requests set assigned_person_id=$2, version=version+1, updated_at=clock_timestamp() where id=$1", [r.id, d.personId]);
    await event(tx, ctx, r.id, "assigned", r.assigned_person_id, d.personId);
    if (person && person.user_id !== ctx.user.id)
      await notifyUsers(tx, ctx, { userIds: [person.user_id], template: "help.notify.assigned", params: { number: r.number }, linkPath: `/help/${r.id}`, dedupeKey: `help-assigned-${r.id}-${r.version + 1}` });
  });
}

/**
 * Move a request to another topic. Nothing leaves a confidential topic: its messages were written
 * for the people named there. Returns whether the caller can still open the request.
 */
export async function moveRequest(ctx: WorkspaceCtx, input: unknown): Promise<{ stillVisible: boolean }> {
  assertModule(ctx, "help");
  const d = parse(changeSchema.extend({ topicId: z.string().uuid("help.error.chooseTopic") }), input);
  return ctxTx(ctx, async (tx) => {
    // The topic is locked first, as in the topic functions, so the two can't block each other.
    const target = await one<{ id: string; confidential: boolean }>(tx, "select id, confidential from help_topics where id=$1 and archived_at is null for share", [d.topicId]);
    const r = await loadAsStaff(tx, ctx, d.requestId, d.version);
    if (r.confidential && r.topic_id !== d.topicId) throw conflict("help.error.moveConfidential");
    if (!target) throw invalid({ topicId: "help.error.chooseTopic" });
    if (r.topic_id === target.id) return { stillVisible: true };
    const people = await deskPeople(tx, ctx, target.id, r.campus_id, r.requester_user_id);
    if (target.confidential && !people.length) throw conflict("help.error.noReader");
    const keeps = people.some((p) => p.employee && p.person_id === r.assigned_person_id);
    await tx.query("update help_requests set topic_id=$2, assigned_person_id=$3, version=version+1, updated_at=clock_timestamp() where id=$1", [r.id, target.id, keeps ? r.assigned_person_id : null]);
    await event(tx, ctx, r.id, "topic", r.topic_id, target.id);
    if (r.assigned_person_id && !keeps) await event(tx, ctx, r.id, "assigned", r.assigned_person_id, null);
    await notifyDesk(tx, ctx, { ...r, topic_id: target.id, assigned_person_id: keeps ? r.assigned_person_id : null }, "help.notify.created", `help-moved-${r.id}-${r.version + 1}`);
    return { stillVisible: people.some((p) => p.user_id === ctx.user.id) };
  });
}
