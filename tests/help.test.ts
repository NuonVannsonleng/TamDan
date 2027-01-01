// Milestone P4-4: help requests. Who can read what, above all in confidential topics.
import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { listInbox } from "@/server/services/announcements";
import { addCampus, listCampuses } from "@/server/services/campuses";
import { createEmployee, offboardEmployee } from "@/server/services/employees";
import * as help from "@/server/services/help";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { listAudit } from "@/server/services/members";
import { addGuardianLink, createStudent } from "@/server/services/students";
import { createT } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser } from "./helpers";

const TODAY = "2026-12-21";
const SECRET = "Zebra secret";
const users: Record<string, UserRow> = {};
const person: Record<string, string> = {};
let north: string;
let general: string;
let private_: string;
let learner2: string;

const as = (who: string, slug = "alpha-help") => ctxFor(users[who], slug, TODAY);
const key = () => randomUUID();
const ask = async (who: string, topicId: string, over: Record<string, unknown> = {}) =>
  help.createRequest(await as(who), { topicId, subject: "Printer broken", body: "It does not print", requestKey: key(), ...over });
const view = async (who: string, id: string) => help.getRequest(await as(who), id);
const queueIds = async (who: string, f: help.QueueFilters = {}) => (await help.listQueue(await as(who), f)).rows.map((r) => r.id);
const inbox = async (who: string) => listInbox(await as(who), "en");
const mk = async (o: WorkspaceCtx, who: string, role: string, personId: string | null, campusId: string | null = null) => {
  users[who] = await makeUser(who, `${who}@help.example.test`);
  const { link } = await createInvitation(o, { email: users[who].email, role, personId, campusId });
  await acceptInvitation(users[who], link.split("/").pop()!);
};

beforeAll(async () => {
  await freshDb();
  users.owner = await makeUser("Owner Help");
  users.ownerB = await makeUser("Owner Beta");
  await makeInstitution(users.owner, "alpha-help");
  await makeInstitution(users.ownerB, "beta-help");
  await systemQuery(`update institutions set modules = modules || '{"help": true, "messaging": true}'::jsonb`);
  const o = await as("owner");
  const [main] = await listCampuses(o);
  north = (await addCampus(o, "North")).id;
  const staff = async (who: string, role: string, campusId: string, scoped = false) => {
    person[who] = (await createEmployee(o, { employeeNumber: `E-${who}`, displayName: who, jobTitle: "Post", isEducator: false, campusIds: [campusId], email: "", startDate: "2026-09-01" })).personId;
    await mk(o, who, role, person[who], scoped ? campusId : null);
  };
  await staff("services", "services_officer", main.id);
  await staff("northdesk", "services_officer", north, true);
  await staff("counsel", "staff", main.id);
  await staff("counsel2", "staff", main.id);
  await staff("clerk", "staff", main.id);
  await staff("northstaff", "staff", north);
  person.noaccount = (await createEmployee(o, { employeeNumber: "E-none", displayName: "No Account", jobTitle: "Post", isEducator: false, campusIds: [main.id], email: "", startDate: "2026-09-01" })).personId;
  const s1 = await createStudent(o, { studentNumber: "S-1", displayName: "Learner One", campusId: main.id });
  learner2 = (await createStudent(o, { studentNumber: "S-2", displayName: "Learner Two", campusId: north })).personId;
  await mk(o, "student", "student", s1.personId);
  const link = await addGuardianLink(o, { studentPersonId: learner2, name: "guardian", email: "guardian@help.example.test", relationship: "mother" });
  await mk(o, "guardian", "guardian", link.guardianPersonId);

  general = (await help.createTopic(o, { name: "General", description: "Anything", sort: "1" })).id;
  private_ = (await help.createTopic(o, { name: "Personal", confidential: "on", sort: "2" })).id;
  await help.addTopicAgent(o, { topicId: private_, personId: person.counsel });
});

describe("topics", () => {
  it("need help.manage for the whole institution", async () => {
    for (const who of ["northdesk", "counsel", "student"]) await expectCode(help.createTopic(await as(who), { name: "X" }), "forbidden");
    await expectCode(help.addTopicAgent(await as("northdesk"), { topicId: private_, personId: person.northdesk }), "forbidden");
    await expectCode(help.listTopics(await as("student")), "forbidden");
    expect((await help.listTopics(await as("counsel"))).map((t) => t.name)).toEqual(["Personal"]);
  });
  it("name only current employees with an account as agents", async () => {
    const o = await as("owner");
    await expectCode(help.addTopicAgent(o, { topicId: general, personId: person.noaccount }), "validation");
    await expectCode(help.addTopicAgent(o, { topicId: general, personId: learner2 }), "not_found");
  });
  it("refuse a name that is in use", async () => {
    const e = (await expectCode(help.createTopic(await as("owner"), { name: "general" }), "validation")) as { fields: Record<string, string> };
    expect(e.fields.name).toBe("help.error.nameTaken");
  });
  it("a confidential topic without a reader isn't offered, and its last reader can't be removed", async () => {
    const o = await as("owner");
    const t = await help.createTopic(o, { name: "Nobody yet", confidential: true });
    expect((await help.listTopicChoices(await as("student"))).map((c) => c.name)).toEqual(["General", "Personal"]);
    await expectCode(ask("student", t.id), "validation");
    // The only agent can't write to themselves.
    expect((await help.listTopicChoices(await as("counsel"))).map((c) => c.name)).toEqual(["General"]);
    await expectCode(ask("counsel", private_), "validation");
    await expectCode(help.removeTopicAgent(o, { topicId: private_, personId: person.counsel }), "conflict");
    await help.setTopicArchived(o, t.id, true);
  });
  it("a confidential topic never becomes open, with or without requests", async () => {
    const o = await as("owner");
    const t = await help.createTopic(o, { name: "Never used", confidential: true });
    await expectCode(help.updateTopic(o, t.id, { name: "Never used", confidential: false }), "conflict");
    await ask("student", private_);
    await expectCode(help.updateTopic(o, private_, { name: "Personal", confidential: false }), "conflict");
    await help.updateTopic(o, private_, { name: "Personal", confidential: true, sort: 2 });
    await help.setTopicArchived(o, t.id, true);
  });
  it("an open topic becomes confidential only with an agent, and managers then lose sight of it", async () => {
    const o = await as("owner");
    const t = await help.createTopic(o, { name: "Turning private" });
    const r = await ask("student", t.id);
    const s = await as("services");
    await help.assignRequest(s, { requestId: r.id, personId: person.services, version: 1 });
    await expectCode(help.updateTopic(o, t.id, { name: "Turning private", confidential: true }), "conflict");
    await help.addTopicAgent(o, { topicId: t.id, personId: person.counsel2 });
    await help.updateTopic(o, t.id, { name: "Turning private", confidential: true });
    await expectCode(view("services", r.id), "not_found");
    expect((await view("counsel2", r.id)).desk!.assignee).toBeNull();
    await help.setTopicArchived(o, t.id, true);
    // Archived topics take nothing new, but their agents keep working.
    await expectCode(ask("student", t.id), "validation");
    expect((await view("counsel2", r.id)).staff).toBe(true);
  });
});

describe("who can read a request", () => {
  it("open topics: requester, agents, and managers of that campus", async () => {
    const r = await ask("student", general);
    for (const who of ["owner", "services"]) expect((await view(who, r.id)).staff).toBe(true);
    expect((await view("student", r.id)).staff).toBe(false);
    for (const who of ["northdesk", "counsel", "clerk", "guardian"]) await expectCode(view(who, r.id), "not_found");
    const n = await ask("northstaff", general);
    expect((await view("northdesk", n.id)).staff).toBe(true);
    expect(await queueIds("northdesk")).toContain(n.id);
    expect(await queueIds("northdesk")).not.toContain(r.id);
    await expectCode(help.listQueue(await as("clerk")), "forbidden");
  });

  it("confidential topics: only the requester and named agents, not the owner; nothing leaks", async () => {
    const before = { audit: (await listAudit(await as("owner"), { limit: 500, offset: 0 })).length, queue: (await help.listQueue(await as("owner"), { status: "all" })).total };
    const r = await ask("student", private_, { subject: SECRET, body: `${SECRET} body`, urgent: true });
    for (const who of ["owner", "services", "clerk", "counsel2", "guardian"]) {
      await expectCode(view(who, r.id), "not_found");
      await expectCode(help.addReply(await as(who), { requestId: r.id, body: "x", requestKey: key() }), "not_found");
      await expectCode(help.setRequestStatus(await as(who), { requestId: r.id, status: "resolved", version: 1 }), "not_found");
      await expectCode(help.assignRequest(await as(who), { requestId: r.id, personId: "", version: 1 }), "not_found");
      await expectCode(help.moveRequest(await as(who), { requestId: r.id, topicId: general, version: 1 }), "not_found");
    }
    const o = await as("owner");
    for (const f of [{ status: "all" }, { status: "all", q: "Zebra" }, { status: "all", q: r.number }, { status: "all", topicId: private_ }]) {
      const l = await help.listQueue(o, f);
      expect(l.rows.map((x) => x.id)).not.toContain(r.id);
      if ("q" in f || "topicId" in f) expect(l.total).toBe(0);
      expect(l.topics.map((t) => t.id)).not.toContain(private_);
    }
    expect((await help.listQueue(o, { status: "all" })).total).toBe(before.queue);
    const audit = await listAudit(o, { limit: 500, offset: 0 });
    expect(audit.length).toBe(before.audit);
    expect(JSON.stringify(await help.listTopics(o))).not.toMatch(/count|request/i);
    // Its agent sees it.
    expect(await queueIds("counsel", { q: "zebra" })).toEqual([r.id]);
    expect((await view("counsel", r.id)).messages[0].body).toBe(`${SECRET} body`);
    expect((await inbox("owner")).filter((i) => i.link_path?.endsWith(r.id))).toEqual([]);
  });

  it("becoming an agent of a confidential topic is audited and shown to the others", async () => {
    const r = await ask("student", private_);
    const s = await as("services");
    await help.addTopicAgent(s, { topicId: private_, personId: person.services });
    expect((await view("services", r.id)).staff).toBe(true);
    const [a] = (await listAudit(await as("owner"), { limit: 5, offset: 0 })).filter((x) => x.action === "help.agent_added");
    expect(a.details).toMatchObject({ personId: person.services, self: true, confidential: true });
    const notice = (await inbox("counsel")).find((i) => i.title.includes("have changed"))!;
    expect(notice.title + notice.body).not.toContain("Personal");
    const agents = (await help.listTopics(await as("counsel")))[0].agents;
    expect(agents.find((x) => x.name === "services")).toMatchObject({ added_by: "services", has_access: true });
    await help.removeTopicAgent(s, { topicId: private_, personId: person.services });
    await expectCode(view("services", r.id), "not_found");
    expect((await inbox("counsel")).filter((i) => i.title.includes("have changed"))).toHaveLength(2);
  });

  it("a second institution's ids are not found", async () => {
    const r = await ask("student", general);
    const b = await as("ownerB", "beta-help");
    await expectCode(help.getRequest(b, r.id), "not_found");
    await expectCode(help.addReply(b, { requestId: r.id, body: "x", requestKey: key() }), "not_found");
    await expectCode(help.updateTopic(b, general, { name: "Mine" }), "not_found");
    await expectCode(help.addTopicAgent(b, { topicId: general, personId: person.counsel }), "not_found");
    await expectCode(help.createRequest(b, { topicId: general, subject: "a", body: "b", requestKey: key() }), "validation");
    await expectCode(help.getRequest(await as("owner"), "not-an-id"), "not_found");
  });
});

describe("asking", () => {
  it("numbers requests, and a retry returns the first one", async () => {
    const k = key();
    const a = await ask("student", general, { requestKey: k });
    expect(a.number).toMatch(/^HELP-\d{6}$/);
    expect(await ask("student", general, { requestKey: k })).toEqual({ ...a, replayed: true });
    await expectCode(ask("student", general, { requestKey: k, body: "Something else" }), "conflict");
    await expectCode(ask("student", general, { requestKey: k, urgent: true }), "conflict");
    await expectCode(ask("services", general, { requestKey: k }), "conflict");
  });
  it("a guardian can name only a linked learner, and that learner's campus answers", async () => {
    await expectCode(ask("guardian", general, { aboutPersonId: person.counsel }), "validation");
    await expectCode(ask("student", general, { aboutPersonId: learner2 }), "validation");
    const r = await ask("guardian", general, { aboutPersonId: learner2 });
    expect((await view("northdesk", r.id)).about_name).toBe("Learner Two");
    expect(await help.linkedLearners(await as("guardian"))).toEqual([{ id: learner2, name: "Learner Two" }]);
    await systemQuery("update guardian_links set revoked_at=now() where student_person_id=$1", [learner2]);
    expect((await view("guardian", r.id)).about_name).toBeNull();
    await systemQuery("update guardian_links set revoked_at=null where student_person_id=$1", [learner2]);
  });
});

describe("the conversation", () => {
  it("internal notes never reach the requester, not even as a sign of activity or a notice", async () => {
    const r = await ask("student", general);
    const s = await as("services");
    const before = { inbox: (await inbox("student")).length, mine: (await help.listMyRequests(await as("student"))).rows.find((x) => x.id === r.id) };
    await help.addReply(s, { requestId: r.id, body: SECRET, internal: "on", requestKey: key() });
    const mine = await view("student", r.id);
    expect(JSON.stringify(mine)).not.toContain(SECRET);
    expect(mine.messages).toHaveLength(1);
    expect(mine.desk).toBeNull();
    expect(mine.events.every((e) => e.by === null && e.kind !== "assigned")).toBe(true);
    expect((await view("services", r.id)).messages[1]).toMatchObject({ internal: true, body: SECRET });
    expect((await inbox("student")).length).toBe(before.inbox);
    expect((await help.listMyRequests(await as("student"))).rows.find((x) => x.id === r.id)).toEqual(before.mine);
    await expectCode(help.addReply(await as("student"), { requestId: r.id, body: "x", internal: true, requestKey: key() }), "forbidden");
  });

  it("nobody handles their own request or sees notes about it", async () => {
    const r = await ask("services", general);
    await help.addReply(await as("owner"), { requestId: r.id, body: SECRET, internal: true, requestKey: key() });
    const own = await view("services", r.id);
    expect(own.staff).toBe(false);
    expect(JSON.stringify(own)).not.toContain(SECRET);
    expect(await queueIds("services")).not.toContain(r.id);
    await expectCode(help.setRequestStatus(await as("services"), { requestId: r.id, status: "resolved", version: 1 }), "forbidden");
    await expectCode(help.assignRequest(await as("owner"), { requestId: r.id, personId: person.services, version: 1 }), "validation");
  });

  it("a requester's reply reopens a waiting or resolved request, and a retry doesn't repeat it", async () => {
    const r = await ask("student", general);
    const s = await as("services");
    for (const status of ["waiting", "resolved"] as const) {
      const v = (await view("services", r.id)).version;
      await help.addReply(s, { requestId: r.id, body: `Now ${status}`, nextStatus: status, version: v, requestKey: key() });
      expect((await view("student", r.id)).status).toBe(status);
      const k = key();
      const first = await help.addReply(await as("student"), { requestId: r.id, body: "Still broken", requestKey: k });
      expect(await help.addReply(await as("student"), { requestId: r.id, body: "Still broken", requestKey: k })).toEqual({ ...first, replayed: true });
      await expectCode(help.addReply(await as("student"), { requestId: r.id, body: "Different", requestKey: k }), "conflict");
      expect((await view("student", r.id)).status).toBe("open");
    }
    const v = await view("services", r.id);
    expect(v.messages).toHaveLength(5);
    expect(v.events.filter((e) => e.kind === "status").map((e) => `${e.old_value}>${e.new_value}`)).toEqual(["open>waiting", "waiting>open", "open>resolved", "resolved>open"]);
    expect((await systemQuery("select resolved_at from help_requests where id=$1", [r.id]))[0].resolved_at).toBeNull();
  });

  it("a change made from an old page is a conflict", async () => {
    const r = await ask("student", general);
    const s = await as("services");
    await help.setRequestStatus(s, { requestId: r.id, status: "in_progress", version: 1 });
    const o = await as("owner");
    await expectCode(help.setRequestStatus(o, { requestId: r.id, status: "resolved", version: 1 }), "conflict");
    await expectCode(help.assignRequest(o, { requestId: r.id, personId: person.services, version: 1 }), "conflict");
    await expectCode(help.moveRequest(o, { requestId: r.id, topicId: private_, version: 1 }), "conflict");
    await expectCode(help.addReply(o, { requestId: r.id, body: "Kept?", nextStatus: "resolved", version: 1, requestKey: key() }), "conflict");
    expect((await view("owner", r.id)).messages).toHaveLength(1);
    await help.assignRequest(o, { requestId: r.id, personId: person.services, version: 2 });
    await help.setRequestUrgent(o, { requestId: r.id, urgent: true, version: 3 });
    expect((await view("owner", r.id)).events.map((e) => e.kind)).toEqual(["created", "status", "assigned", "urgent"]);
  });

  it("only people who can read it can be assigned; someone who leaves counts as nobody", async () => {
    const o = await as("owner");
    const r = await ask("student", general);
    for (const who of ["clerk", "northdesk"]) await expectCode(help.assignRequest(o, { requestId: r.id, personId: person[who], version: 1 }), "validation");
    person.temp = (await createEmployee(o, { employeeNumber: "E-temp", displayName: "temp", jobTitle: "Post", isEducator: false, email: "", startDate: "2026-09-01" })).personId;
    await mk(o, "temp", "staff", person.temp);
    await help.addTopicAgent(o, { topicId: general, personId: person.temp });
    await help.assignRequest(o, { requestId: r.id, personId: person.temp, version: 1 });
    expect(await queueIds("temp", { who: "mine" })).toEqual([r.id]);
    expect(await queueIds("owner", { who: "unassigned" })).not.toContain(r.id);
    await offboardEmployee(o, person.temp, { endDate: "2026-12-01", reason: "left" });
    expect(await queueIds("owner", { who: "unassigned" })).toContain(r.id);
    expect((await view("owner", r.id)).desk!.assignee).toBeNull();
    await help.removeTopicAgent(o, { topicId: general, personId: person.temp });
  });
});

describe("moving", () => {
  it("nothing leaves a confidential topic", async () => {
    const o = await as("owner");
    await help.addTopicAgent(o, { topicId: general, personId: person.counsel });
    const r = await ask("student", private_);
    const c = await as("counsel");
    const e = (await expectCode(help.moveRequest(c, { requestId: r.id, topicId: general, version: 1 }), "conflict")) as { messageKey: string };
    expect(e.messageKey).toBe("help.error.moveConfidential");
    expect((await view("counsel", r.id)).desk!.moveTo).toEqual([]);
    await help.removeTopicAgent(o, { topicId: general, personId: person.counsel });
  });
  it("moving into a confidential topic closes it for managers", async () => {
    const r = await ask("student", general);
    const s = await as("services");
    await help.assignRequest(s, { requestId: r.id, personId: person.services, version: 1 });
    expect(await help.moveRequest(s, { requestId: r.id, topicId: private_, version: 2 })).toEqual({ stillVisible: false });
    await expectCode(view("services", r.id), "not_found");
    const v = await view("counsel", r.id);
    expect(v.desk!.assignee).toBeNull();
    expect((await inbox("counsel")).some((i) => i.link_path === `/help/${r.id}`)).toBe(true);
    // The requester learns who can read it now.
    expect((await view("student", r.id)).events.at(-1)).toMatchObject({ kind: "topic", old_value: "General", new_value: "Personal" });
  });
});

describe("the queue", () => {
  it("shows open first, then urgent, then oldest, with filters and search", async () => {
    const t = (await help.createTopic(await as("owner"), { name: "Queue topic" })).id;
    const s = await as("services");
    const [a, b, c, d] = [await ask("student", t, { subject: "100% first" }), await ask("student", t), await ask("student", t, { urgent: "on" }), await ask("student", t, { urgent: "on" })];
    await help.setRequestStatus(s, { requestId: d.id, status: "in_progress", version: 1 });
    const list = await help.listQueue(s, { topicId: t });
    expect(list.rows.map((r) => r.id)).toEqual([c.id, a.id, b.id, d.id]);
    expect(list.rows[0]).toMatchObject({ requester_name: "Learner One", needs_answer: true });
    expect(await queueIds("services", { topicId: t, q: "100%" })).toEqual([a.id]);
    expect(await queueIds("services", { topicId: t, q: b.number.toLowerCase() })).toEqual([b.id]);
    expect(await queueIds("services", { topicId: t, status: "in_progress" })).toEqual([d.id]);
    await help.setRequestStatus(s, { requestId: a.id, status: "resolved", version: 1 });
    expect(await queueIds("services", { topicId: t })).not.toContain(a.id);
    expect(await queueIds("services", { topicId: t, status: "all" })).toEqual([c.id, b.id, d.id, a.id]);
    await systemQuery(
      `insert into help_requests (institution_id, number, topic_id, campus_id, requester_user_id, requester_person_id, subject, request_key)
       select institution_id, 'X-'||n, topic_id, campus_id, requester_user_id, requester_person_id, 'Bulk', 'bulk-'||n from help_requests, generate_series(1,60) n where id=$1`,
      [a.id],
    );
    const p2 = await help.listQueue(s, { topicId: t, q: "bulk", page: 2 });
    expect([p2.total, p2.rows.length]).toEqual([60, 10]);
    await systemQuery("delete from help_requests where subject='Bulk'");
  });
});

describe("notices", () => {
  it("give the number only, and go to the assigned person or else the agents", async () => {
    const o = await as("owner");
    await help.addTopicAgent(o, { topicId: private_, personId: person.counsel2 });
    const r = await ask("student", private_, { subject: SECRET, body: SECRET });
    const about = async (who: string) => (await inbox(who)).filter((i) => i.link_path === `/help/${r.id}`);
    expect([(await about("counsel")).length, (await about("counsel2")).length, (await about("owner")).length]).toEqual([1, 1, 0]);
    await help.assignRequest(await as("counsel"), { requestId: r.id, personId: person.counsel, version: 1 });
    await help.addReply(await as("student"), { requestId: r.id, body: `${SECRET} more`, requestKey: key() });
    expect([(await about("counsel")).length, (await about("counsel2")).length]).toEqual([2, 1]);
    await help.addReply(await as("counsel"), { requestId: r.id, body: SECRET, requestKey: key() });
    await help.setRequestStatus(await as("counsel"), { requestId: r.id, status: "resolved", version: 2 });
    expect(await about("student")).toHaveLength(2);
    const stored = await systemQuery("select title, body, params, template_key from announcements where kind='notice'");
    const queued = await systemQuery("select subject, body, params, template_key from message_batches");
    expect(stored.length).toBeGreaterThan(5);
    expect(queued.length).toBe(stored.length);
    for (const row of [...stored, ...queued]) expect(JSON.stringify(row)).not.toMatch(/Zebra|Personal|General|Learner|counsel|printer/i);
    for (const i of await about("student")) expect(i.title).toContain(r.number);
  });
  it("without agents, the people who manage help requests are told", async () => {
    const t = (await help.createTopic(await as("owner"), { name: "Without agents" })).id;
    const r = await ask("student", t);
    const got = async (who: string) => (await inbox(who)).some((i) => i.link_path === `/help/${r.id}`);
    expect([await got("owner"), await got("services"), await got("northdesk"), await got("counsel")]).toEqual([true, true, false, false]);
  });
});

describe("module and texts", () => {
  it("module off refuses everyone, the owner included", async () => {
    const r = await ask("student", general);
    const set = (on: boolean) => systemQuery(`update institutions set modules = modules || '{"help": ${on}}' where slug='alpha-help'`);
    await set(false);
    const o = await as("owner");
    for (const p of [
      () => help.listTopicChoices(o),
      () => help.linkedLearners(o),
      () => help.listTopics(o),
      () => help.createTopic(o, { name: "X" }),
      () => help.updateTopic(o, general, { name: "X" }),
      () => help.setTopicArchived(o, general, true),
      () => help.addTopicAgent(o, {}),
      () => help.removeTopicAgent(o, {}),
      () => help.createRequest(o, {}),
      () => help.listMyRequests(o),
      () => help.listQueue(o),
      () => help.getRequest(o, r.id),
      () => help.addReply(o, {}),
      () => help.setRequestStatus(o, {}),
      () => help.setRequestUrgent(o, {}),
      () => help.assignRequest(o, {}),
      () => help.moveRequest(o, {}),
    ])
      await expectCode(p(), "forbidden");
    await set(true);
  });
  it("English and Khmer have the same keys and placeholders", () => {
    const en = messagesFor("en");
    const km = messagesFor("km");
    const marks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
    for (const k of Object.keys(en).filter((x) => /^(help|messaging)\./.test(x))) {
      if (en[k] !== "Telegram") expect(km[k], k).toMatch(/[\u1780-\u17ff]|^\{/); // a brand name stays as it is
      expect(marks(km[k]), k).toBe(marks(en[k]));
    }
    expect(createT(en)("help.notify.created.title", { number: "HELP-1" })).toBe("Help request HELP-1 needs an answer");
  });
});
