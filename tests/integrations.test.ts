// Milestone P5-3: read-only API, private calendar addresses and webhooks.
import { createHash, createHmac, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as apiGet } from "@/app/api/v1/[resource]/route";
import { GET as calendarGet } from "@/app/api/calendar/[file]/route";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import { systemQuery } from "@/server/db";
import type { UserRow } from "@/server/services/accounts";
import { addMeetingRule, archiveSection, assignTeacher, cancelSession, createCourse, createRoom, createSection, endTeachingAssignment, listSessions } from "@/server/services/academics";
import { correctEntry, getRegister, saveDraft, sessionsOn, submitRegister } from "@/server/services/attendance";
import { audit } from "@/server/services/audit";
import { calendarText, createFeed, myFeed, turnOffFeed } from "@/server/services/calendar-feed";
import { listCampuses } from "@/server/services/campuses";
import { createEmployee } from "@/server/services/employees";
import { createApiKey, createEndpoint, getEndpoint, listApiKeys, listEndpoints, maxExpiry, retryDeliveries, revokeApiKey, sendTestEvent, setEndpointStatus, updateEndpoint } from "@/server/services/integrations";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { endMembership } from "@/server/services/members";
import { BAD_KEY_LIMIT, KEY_LIMIT } from "@/server/services/public-api";
import { createStudent, enroll, updateStudent } from "@/server/services/students";
import { checkWebhookUrl, createHttpsSender, currentSender, isPublicAddress, simulatedSender, type OutgoingWebhook, type WebhookSender } from "@/server/services/webhook-sender";
import { deliverWebhooks, MAX_ATTEMPTS, PAUSE_AFTER_FAILURES, signWebhook } from "@/server/services/webhooks-core";
import { seedIntegrations } from "@/server/dev/seed-integrations";
import { addDays } from "@/lib/dates";
import { buildCalendar, foldLine, icsText, localToUtc } from "@/lib/ics";
import { API_SCOPES, WEBHOOK_EVENT_GROUPS, WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT, webhookEventFor } from "@/lib/integrations";
import { messagesFor } from "@/lib/messages";
import en from "../messages/en/integrations.json";
import km from "../messages/km/integrations.json";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

let owner: UserRow;
let a: WorkspaceCtx;
let b: WorkspaceCtx;
let teacher: UserRow;
let pupil: UserRow;
let campusId: string;
let sectionId: string;
let otherSectionId: string;
const learners: string[] = [];

const fresh = (u: UserRow = owner, slug = "alpha-int") => ctxFor(u, slug);
const setModules = (id: string, m: object) => systemQuery("update institutions set modules = modules || $2::jsonb where id=$1", [id, JSON.stringify(m)]);

/** Put an institution on other terms while fn runs. ended: 100 days ago, so the workspace is read-only. */
async function onPlan<T>(ctx: WorkspaceCtx, terms: { modules?: string[] | null; ended?: boolean }, fn: () => Promise<T>): Promise<T> {
  const id = ctx.institution.id;
  const before = await systemQuery<{ id: string }>("update subscription_periods set revoked_at=now() where institution_id=$1 and revoked_at is null returning id", [id]);
  const [p] = await systemQuery<{ id: string }>(
    "insert into subscription_periods (institution_id, kind, modules, starts_on, ends_on) values ($1,$2,$3,$4,$5) returning id",
    [id, terms.ended ? "trial" : "free", terms.modules ?? null, addDays(ctx.today, terms.ended ? -130 : 0), terms.ended ? addDays(ctx.today, -100) : null],
  );
  try {
    return await fn();
  } finally {
    await systemQuery("update subscription_periods set revoked_at=now() where id=$1", [p.id]);
    await systemQuery("update subscription_periods set revoked_at=null where id = any($1::uuid[])", [before.map((x) => x.id)]);
  }
}

async function join(ctx: WorkspaceCtx, displayName: string, role: string, personId: string) {
  const u = await makeUser(displayName);
  await acceptInvitation(u, tokenOf((await createInvitation(ctx, { email: u.email, role, personId })).link));
  return u;
}

const newKey = async (ctx: WorkspaceCtx, scopes: string[] = [...API_SCOPES], expiresOn = addDays(ctx.today, 30)) => createApiKey(ctx, { requestKey: randomUUID(), name: "Test key", scopes, expiresOn });
async function call(resource: string, auth: string | null, query = "", ip = "192.0.2.1") {
  const res = await apiGet(new Request(`https://tamdan.test/api/v1/${resource}${query}`, { headers: { "x-forwarded-for": ip, ...(auth === null ? {} : { authorization: auth }) } }), {
    params: Promise.resolve({ resource }),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: JSON.parse(text) as { data: Record<string, any>[]; next_cursor: string | null; error: { code: string; message: string } } };
}
const get = (resource: string, key: string, query = "") => call(resource, `Bearer ${key}`, query);

const feedOf = async (u: UserRow) => {
  const ctx = await fresh(u);
  await turnOffFeed(ctx);
  return (await createFeed(ctx, { requestKey: randomUUID() })).url;
};
const fetchCalendar = async (url: string) => {
  const res = await calendarGet(new Request(url), { params: Promise.resolve({ file: url.split("/").pop()! }) });
  return { status: res.status, text: await res.text(), headers: res.headers };
};
const unfold = (ics: string) => ics.replace(/\r\n /g, "");
const meetings = (ics: string) => unfold(ics).split("BEGIN:VEVENT").slice(1);

const newEndpoint = (ctx: WorkspaceCtx, eventTypes: string[] = ["student.created"], url = "https://receiver.example/hook") => createEndpoint(ctx, { requestKey: randomUUID(), name: "Receiver", url, eventTypes });
const events = (id = a.institution.id) => systemQuery<{ id: string; type: string; data: Record<string, unknown> }>("select id, type, data from webhook_events where institution_id=$1 order by created_at", [id]);
const deliveries = (endpointId: string) =>
  systemQuery<{ id: string; status: string; attempts: number; reason: string | null; simulated: boolean; response_code: number | null }>(
    "select id, status, attempts, reason, simulated, response_code from webhook_deliveries where endpoint_id=$1 order by created_at",
    [endpointId],
  );
const clearWebhooks = async () => {
  for (const t of ["webhook_deliveries", "webhook_events", "webhook_endpoints"]) await systemQuery(`delete from ${t}`);
};
let sn = 100;
const addStudent = async (ctx: WorkspaceCtx = a, more: object = {}) =>
  (await createStudent(ctx, { studentNumber: `X-${++sn}`, displayName: `Extra ${sn}`, campusId: (await listCampuses(ctx))[0].id, ...more })).personId;
const later = (hours: number) => new Date(Date.now() + hours * 3600_000);

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Olive Owner");
  const ownerB = await makeUser("Bora Owner");
  await makeInstitution(owner, "alpha-int");
  await makeInstitution(ownerB, "beta-int");
  await systemQuery(`update institutions set modules = modules || '{"integrations": true}'::jsonb`);
  a = await fresh();
  b = await ctxFor(ownerB, "beta-int");
  // Meetings are valid from the day they are entered, so the timetable is set up "last month".
  const early = await ctxFor(owner, "alpha-int", addDays(a.today, -40));
  campusId = (await listCampuses(a))[0].id;
  const course = (await createCourse(early, { name: "គណិតវិទ្យា, algebra; part 1", code: "M1" })) as { id: string };
  const room = (await createRoom(early, { name: "Room 12", campusId })) as { id: string };
  sectionId = (await createSection(early, { name: "ថ្នាក់ទី៧ក", kind: "homeroom", campusId, courseId: course.id, roomId: room.id })).id;
  otherSectionId = (await createSection(early, { name: "Grade 8B", kind: "homeroom", campusId })).id;
  for (let weekday = 1; weekday <= 7; weekday++) {
    await addMeetingRule(early, { sectionId, weekday, startTime: "07:30", endTime: "08:15" });
    await addMeetingRule(early, { sectionId: otherSectionId, weekday, startTime: "13:00", endTime: "13:45" });
  }
  const teacherPerson = (
    await createEmployee(a, { employeeNumber: "E-1", displayName: "Tola Teacher", localName: "តុលា", jobTitle: "Secret job title", isEducator: true, campusIds: [campusId], email: "tola.private@example.test", phone: "+855 12 555 001", startDate: addDays(a.today, -60) })
  ).personId;
  await assignTeacher(a, { sectionId, personId: teacherPerson, startDate: addDays(a.today, -10) });
  for (let i = 1; i <= 7; i++) {
    const p = await createStudent(a, {
      studentNumber: `S-${i}`,
      displayName: `Learner ${i}`,
      localName: "សុខា",
      campusId,
      birthDate: "2012-03-04",
      phone: "+855 12 555 777",
      email: `private${i}@example.test`,
      emergencyContactName: "Emergency Person",
      emergencyContactPhone: "+855 12 555 999",
    });
    learners.push(p.personId);
    await enroll(a, { personId: p.personId, sectionId, startDate: addDays(a.today, -20) });
  }
  teacher = await join(a, "Tola Teacher", "teacher", teacherPerson);
  pupil = await join(a, "Learner One", "student", learners[0]);

  // Two submitted registers (one corrected) and one draft.
  const t = await fresh(teacher);
  const mark = async (day: number, submit: boolean) => {
    const [s] = await sessionsOn(t, addDays(t.today, day), { mine: true });
    const marks = learners.map((personId, i) => ({ personId, status: i === 0 ? ("absent" as const) : ("present" as const), note: "private note" }));
    if (submit) await submitRegister(t, { sessionId: s.id, baseVersion: 0, submitKey: randomUUID(), marks });
    else await saveDraft(t, { sessionId: s.id, baseVersion: 0, marks });
    return s.id;
  };
  const first = await mark(-2, true);
  await mark(-1, true);
  await mark(0, false);
  await correctEntry(t, { entryId: (await getRegister(t, first)).entries.find((e) => e.person_id === learners[0])!.entry_id!, newStatus: "excused", reason: "private correction reason" });

  await addStudent(b, { displayName: "Beta Only" });
});
beforeEach(async () => {
  await systemQuery("delete from rate_limits");
});

// ───────────────────────── API ─────────────────────────

describe("API keys", () => {
  it("shows the key once, stores its hash, and makes one key per request", async () => {
    const requestKey = randomUUID();
    const input = { requestKey, name: "Website", scopes: ["classes", "students"], expiresOn: addDays(a.today, 10) };
    const { key } = await createApiKey(a, input);
    expect(key).toMatch(/^tdk_[A-Za-z0-9_-]{43}$/);
    const [row] = await systemQuery<Record<string, unknown>>("select * from api_keys where id=$1", [requestKey]);
    expect(row.key_hash).toBe(createHash("sha256").update(key).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(key);
    expect(key.startsWith(row.key_prefix as string)).toBe(true);
    expect(row.scopes).toEqual(["students", "classes"]);
    await expectCode(createApiKey(a, input), "conflict");
    expect(JSON.stringify(await listApiKeys(a))).not.toContain(row.key_hash);
    const [log] = await systemQuery<{ details: object }>("select details from audit_events where action='api_key.created' and target_id=$1", [requestKey]);
    expect(JSON.stringify(log.details)).not.toContain(key.slice(0, 10));
  });

  it("needs a name, a scope and an expiry within one year", async () => {
    const make = (d: object) => createApiKey(a, { requestKey: randomUUID(), name: "K", scopes: ["students"], expiresOn: a.today, ...d });
    await make({});
    await make({ expiresOn: maxExpiry(a.today) });
    for (const bad of [{ name: " " }, { scopes: [] }, { scopes: ["payroll"] }, { expiresOn: "" }, { expiresOn: "2027-02-31" }, { expiresOn: addDays(a.today, -1) }, { expiresOn: addDays(maxExpiry(a.today), 1) }])
      await expectCode(make(bad), "validation");
    expect(maxExpiry("2026-12-22")).toBe("2027-12-22");
    expect(maxExpiry("2028-02-29")).toBe("2029-03-01");
  });

  it("only the owner manages keys and webhooks, and only their own institution's", async () => {
    const t = await fresh(teacher);
    const { id } = await newKey(a);
    const hook = await newEndpoint(a);
    for (const p of [
      () => listApiKeys(t),
      () => newKey(t),
      () => revokeApiKey(t, id),
      () => listEndpoints(t),
      () => newEndpoint(t),
      () => setEndpointStatus(t, { endpointId: hook.id, status: "removed" }),
      () => getEndpoint(t, hook.id),
    ])
      await expectCode(p(), "forbidden");
    for (const p of [
      () => revokeApiKey(b, id),
      () => getEndpoint(b, hook.id),
      () => updateEndpoint(b, { endpointId: hook.id, name: "x", eventTypes: ["student.created"] }),
      () => setEndpointStatus(b, { endpointId: hook.id, status: "paused" }),
      () => retryDeliveries(b, { endpointId: hook.id }),
      () => sendTestEvent(b, { endpointId: hook.id, requestKey: randomUUID() }),
    ])
      await expectCode(p(), "not_found");
    expect((await listApiKeys(b)).map((k) => k.id)).not.toContain(id);
    await clearWebhooks();
  });

  it("workspace code can't read key hashes, calendar hashes or signing secrets", async () => {
    for (const sql of [
      "select key_hash from api_keys",
      "select * from api_keys",
      "select token_hash from calendar_feeds",
      "select secret from webhook_endpoints",
      "select * from webhook_endpoints",
      "update webhook_endpoints set secret='x'",
      "update webhook_endpoints set url='https://x.example'",
      "update api_keys set expires_on='2099-01-01'",
      "update api_keys set key_hash='x'",
    ])
      await expect(ctxTx(a, (tx) => tx.query(sql)), sql).rejects.toMatchObject({ code: "42501" });
  });
});

describe("read-only API", () => {
  let key: string;
  beforeAll(async () => {
    key = (await newKey(a)).key;
  });

  it("answers missing, malformed, unknown, expired and revoked keys identically", async () => {
    const revoked = await newKey(a);
    await revokeApiKey(a, revoked.id);
    await revokeApiKey(a, revoked.id);
    const expired = await newKey(a, ["students"], a.today);
    expect((await get("students", expired.key)).status).toBe(200); // works through its last day
    await systemQuery("update api_keys set expires_on=$2 where id=$1", [expired.id, addDays(a.today, -1)]);
    const answers = [];
    for (const auth of [null, "", "Bearer", "Bearer nonsense", `Basic ${key}`, `Bearer tdk_${"A".repeat(43)}`, `Bearer ${revoked.key}`, `Bearer ${expired.key}`]) {
      const r = await call("students", auth);
      answers.push(JSON.stringify([r.status, r.text, [...r.headers]]));
    }
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).toContain("unauthorized");
    expect(JSON.parse(answers[0])[0]).toBe(401);
  });

  it("never accepts a key in the address", async () => {
    for (const q of [`?key=${key}`, `?api_key=${key}`, `?access_token=${key}`]) expect((await call("students", null, q)).status).toBe(401);
    const r = await get("students", key, `?key=${key}`);
    expect(r.status).toBe(400);
    expect(r.text).not.toContain(key);
  });

  it("returns the documented fields and nothing private", async () => {
    const page = readFileSync("src/app/w/[slug]/integrations/api/page.tsx", "utf8");
    const shape = (v: unknown): string => (Array.isArray(v) ? `[${shape(v[0])}]` : v && typeof v === "object" ? `{${Object.keys(v).join(", ")}}` : "");
    for (const scope of API_SCOPES) {
      const r = await get(scope, key);
      expect(r.status, scope).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(r.headers.get("content-type")).toContain("application/json");
      expect(r.body.data.length, scope).toBeGreaterThan(0);
      const sample = r.body.data.find((x) => Object.values(x).every((v) => v !== null && (!Array.isArray(v) || v.length)))!;
      const fields = Object.entries(sample)
        .map(([k, v]) => (shape(v) ? `${k} ${shape(v)}${k === "course" ? " | null" : ""}` : k))
        .join(", ");
      expect(page, scope).toContain(`${scope}: "${fields}"`);
      // Values and field names that must never leave. Random ids are taken out first: they can contain "555" by chance.
      expect(r.text.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "")).not.toMatch(/2012-03-04|555|@example|Emergency|private|Secret job|birth|phone|email|address|contact|note|reason|guardian|job|_after/i);
    }
    const s = (await get("students", key)).body.data.find((x) => x.id === learners[0])!;
    expect(s).toEqual({ id: learners[0], name: "Learner 1", local_name: "សុខា", number: "S-1", status: "active", campus: { id: campusId, name: expect.any(String) }, classes: [{ id: sectionId, name: "ថ្នាក់ទី៧ក" }] });
  });

  it("gives attendance from submitted registers only, with the corrected mark", async () => {
    const all = (await get("attendance", key)).body.data;
    expect(all.map((x) => x.date)).toEqual([...Array(7).fill(addDays(a.today, -2)), ...Array(7).fill(addDays(a.today, -1))]);
    expect(all.find((x) => x.student_id === learners[0] && x.date === addDays(a.today, -2))!.status).toBe("excused");
    const one = addDays(a.today, -1);
    expect((await get("attendance", key, `?from=${one}&to=${one}`)).body.data).toHaveLength(7);
    expect((await get("attendance", key, `?from=${a.today}`)).body.data).toEqual([]);
    for (const q of ["?from=yesterday", "?from=2026-02-31", `?from=${a.today}&to=${one}`, `?from=${one}&from=${one}`]) expect((await get("attendance", key, q)).body.error.code, q).toBe("invalid_parameter");
    expect((await get("students", key, `?from=${one}`)).status).toBe(400);
  });

  it("pages without gaps or repeats", async () => {
    for (const [resource, limit] of [["students", 3], ["attendance", 4], ["enrollments", 7]] as const) {
      const whole = (await get(resource, key, "?limit=200")).body;
      expect(whole.next_cursor).toBeNull();
      const seen: string[] = [];
      let cursor: string | null = "";
      let pages = 0;
      while (cursor !== null) {
        const r: { data: Record<string, any>[]; next_cursor: string | null } = (await get(resource, key, `?limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`)).body;
        expect(r.data.length).toBeLessThanOrEqual(limit);
        seen.push(...r.data.map((x) => x.id as string));
        cursor = r.next_cursor;
        pages++;
      }
      expect(seen).toEqual(whole.data.map((x) => x.id));
      expect(new Set(seen).size).toBe(seen.length);
      expect(pages).toBe(Math.ceil(seen.length / limit));
    }
  });

  it("refuses bad limits and cursors", async () => {
    for (const q of ["?limit=0", "?limit=201", "?limit=-1", "?limit=ten", "?limit=1.5", "?page=2"]) expect((await get("students", key, q)).body.error.code, q).toBe("invalid_parameter");
    const own = (await get("students", key, "?limit=1")).body.next_cursor!;
    expect((await get("classes", key, `?cursor=${own}`)).body.error.code).toBe("invalid_cursor");
    const forged = Buffer.from(JSON.stringify(["students", "' or 1=1"])).toString("base64url");
    for (const c of ["x", "", forged]) expect((await get("students", key, `?cursor=${c}`)).body.error.code).toBe("invalid_cursor");
  });

  it("refuses a resource outside the key's scopes, and unknown ones", async () => {
    const narrow = (await newKey(a, ["classes"])).key;
    expect((await get("classes", narrow)).status).toBe(200);
    for (const s of ["students", "employees", "enrollments", "attendance"]) {
      const r = await get(s, narrow);
      expect([r.status, r.body.error.code]).toEqual([403, "missing_scope"]);
    }
    for (const s of ["payroll", "constructor", "__proto__"]) expect((await get(s, key)).status).toBe(404);
  });

  it("stays inside its institution", async () => {
    const other = (await newKey(b)).key;
    expect((await get("students", other)).body.data.map((x) => x.name)).toEqual(["Beta Only"]);
    for (const s of ["employees", "classes", "enrollments", "attendance"]) expect((await get(s, other)).body.data, s).toEqual([]);
    expect((await get("students", key, "?limit=200")).text).not.toContain("Beta Only");
    // A position taken from another institution opens nothing there.
    const cursor = (await get("students", key, "?limit=1")).body.next_cursor;
    expect((await get("students", other, `?cursor=${cursor}`)).text).not.toContain("Learner");
  });

  it("stops when the module is off, not in the plan, or the institution is suspended", async () => {
    const code = async (resource = "students") => {
      const r = await get(resource, key);
      return [r.status, r.body.error?.code];
    };
    await setModules(a.institution.id, { integrations: false });
    expect(await code()).toEqual([403, "module_off"]);
    await setModules(a.institution.id, { integrations: true, attendance: false });
    expect(await code("attendance")).toEqual([403, "module_off"]);
    expect(await code()).toEqual([200, undefined]);
    await setModules(a.institution.id, { attendance: true });
    await onPlan(a, { modules: ["fees"] }, async () => expect(await code()).toEqual([403, "module_not_in_plan"]));
    await systemQuery("update institutions set status='suspended' where id=$1", [a.institution.id]);
    expect(await code()).toEqual([403, "institution_suspended"]);
    await systemQuery("update institutions set status='active' where id=$1", [a.institution.id]);
    expect(await code()).toEqual([200, undefined]);
  });

  it("keeps reading in a read-only workspace; new keys are refused and revoking works", async () => {
    const extra = await newKey(a);
    await onPlan(a, { modules: ["integrations"], ended: true }, async () => {
      const ro = await fresh();
      expect(ro.plan.state).toBe("read_only");
      expect((await get("students", key)).status).toBe(200);
      expect(await expectCode(newKey(ro), "forbidden")).toMatchObject({ messageKey: "error.planReadOnly" });
      await revokeApiKey(ro, extra.id);
      expect((await get("students", extra.key)).status).toBe(401);
    });
    await onPlan(a, { modules: [], ended: true }, async () => expect((await get("students", key)).body.error.code).toBe("module_not_in_plan"));
  });

  it("limits requests per key, and refused requests per IP address without locking out good keys", async () => {
    const { id, key: k } = await newKey(a, ["classes"]);
    await get("classes", k);
    await systemQuery("update rate_limits set count=$2 where key=$1", [`api-key:${id}`, KEY_LIMIT]);
    const r = await get("classes", k);
    expect([r.status, r.body.error.code, r.headers.get("retry-after")]).toEqual([429, "rate_limited", "60"]);
    expect((await get("classes", key)).status).toBe(200);

    for (let i = 0; i < BAD_KEY_LIMIT; i++) expect((await call("students", "Bearer bad", "", "198.51.100.7")).status).toBe(401);
    expect((await call("students", "Bearer bad", "", "198.51.100.7")).status).toBe(429);
    expect((await call("students", "Bearer bad", "", "198.51.100.8")).status).toBe(401);
    expect((await call("students", `Bearer ${key}`, "", "198.51.100.7")).status).toBe(200);
  });

  it("records last use and daily counts for the owner", async () => {
    const { id, key: k } = await newKey(a, ["classes", "students"]);
    expect((await listApiKeys(a)).find((x) => x.id === id)).toMatchObject({ last_used_at: null, usage: [], state: "active" });
    await get("classes", k);
    await get("classes", k, "?limit=1");
    await get("students", k, "?limit=2");
    await get("students", k, "?limit=0"); // refused: not counted
    const row = (await listApiKeys(a)).find((x) => x.id === id)!;
    expect(row.last_used_at).not.toBeNull();
    expect(row.usage).toEqual([
      { day: a.today, resource: "classes", requests: 2, records: 3 },
      { day: a.today, resource: "students", requests: 1, records: 2 },
    ]);
  });
});

// ───────────────────────── Calendar ─────────────────────────

describe("iCalendar text", () => {
  it("folds at 75 octets without cutting a Khmer letter", () => {
    const line = `SUMMARY:${"គណិតវិទ្យាថ្នាក់ទី៧".repeat(8)} and 🎓${"x".repeat(100)}`;
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(4);
    for (const p of parts) {
      expect(Buffer.byteLength(p)).toBeLessThanOrEqual(75);
      expect(Buffer.from(p).toString("utf8")).toBe(p);
    }
    for (const p of parts.slice(1)) expect(p[0]).toBe(" ");
    expect(unfold(folded)).toBe(line);
    expect(foldLine("x".repeat(75))).toBe("x".repeat(75));
  });
  it("escapes text and uses CRLF only", () => {
    expect(icsText("a\\b;c,d\r\ne\nf\u0007")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
    const at = new Date("2026-09-01T00:30:00Z");
    const ics = buildCalendar("School, A", [{ uid: "u1", start: at, end: at, summary: "S\r\nBEGIN:VEVENT", location: null, cancelled: false }], at);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.split("\r\n").filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    expect(ics).toContain("DTSTART:20260901T003000Z\r\n");
  });
  it("turns local times into UTC, also around a clock change", () => {
    expect(localToUtc("2026-09-01", "07:30:00", "Asia/Phnom_Penh").toISOString()).toBe("2026-09-01T00:30:00.000Z");
    expect(localToUtc("2026-03-28", "09:00", "Europe/Paris").toISOString()).toBe("2026-03-28T08:00:00.000Z");
    expect(localToUtc("2026-03-29", "09:00", "Europe/Paris").toISOString()).toBe("2026-03-29T07:00:00.000Z");
    expect(localToUtc("2026-10-25", "00:30", "Europe/Paris").toISOString()).toBe("2026-10-24T22:30:00.000Z");
    expect(localToUtc("2026-01-01", "01:00", "America/New_York").toISOString()).toBe("2026-01-01T06:00:00.000Z");
  });
});

describe("private calendar address", () => {
  it("stores a hash, is shown once, and is made once per request", async () => {
    const t = await fresh(teacher);
    const requestKey = randomUUID();
    const { url } = await createFeed(t, { requestKey });
    const token = url.split("/").pop()!.replace(".ics", "");
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const [row] = await systemQuery<Record<string, unknown>>("select * from calendar_feeds where id=$1", [requestKey]);
    expect(row.token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(await myFeed(t))).not.toContain(token);
    await expectCode(createFeed(t, { requestKey }), "conflict");
    await expectCode(createFeed(t, { requestKey, replace: "true" }), "conflict");
    await expectCode(createFeed(t, { requestKey: randomUUID() }), "conflict");
    expect((await fetchCalendar(url)).status).toBe(200); // none of these ended the first one
    const next = await createFeed(t, { requestKey: randomUUID(), replace: "true" });
    expect((await fetchCalendar(url)).status).toBe(404);
    expect((await fetchCalendar(next.url)).status).toBe(200);
    expect((await myFeed(t)).active!.last_used_at).not.toBeNull();
    await turnOffFeed(t);
    await turnOffFeed(t);
    expect((await fetchCalendar(next.url)).status).toBe(404);
    expect((await myFeed(t)).active).toBeNull();
  });

  it("holds the teacher's own meetings, in UTC, with cancelled ones marked and no names of people", async () => {
    const day = addDays(a.today, 3);
    const [s] = await listSessions(a, { from: day, to: day, sectionIds: [sectionId] });
    await cancelSession(a, s.id, "Tola Teacher is ill");
    const r = await fetchCalendar(await feedOf(teacher));
    expect(r.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(r.headers.get("cache-control")).toContain("no-store");
    for (const line of r.text.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    const items = meetings(r.text);
    // Assigned ten days ago: nothing earlier. Then every day until 120 days ahead, without gaps.
    expect(items).toHaveLength(10 + 1 + 120);
    const uids = items.map((i) => /UID:(.+)\r/.exec(i)![1]);
    expect(new Set(uids).size).toBe(items.length);
    const cancelled = items.filter((i) => i.includes("STATUS:CANCELLED"));
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toContain(`UID:${s.id}@tamdan\r\n`);
    expect(cancelled[0]).toContain("SUMMARY:Cancelled: គណិតវិទ្យា\\, algebra\\; part 1 (ថ្នាក់ទី៧ក)\r\n");
    expect(cancelled[0]).toContain(`DTSTART:${day.replaceAll("-", "")}T003000Z\r\n`);
    expect(cancelled[0]).toContain(`DTEND:${day.replaceAll("-", "")}T011500Z\r\n`);
    expect(items[0]).toContain("LOCATION:Room 12\r\n");
    expect(unfold(r.text)).not.toMatch(/Tola|តុលា| ill|Learner|8B/);
    // The same meetings keep the same UIDs.
    const again = await calendarText((await feedOf(teacher)).split("/").pop()!.replace(".ics", ""));
    expect(meetings(again!).map((i) => /UID:(.+)\r/.exec(i)![1])).toEqual(uids);
  });

  it("gives a learner their own classes, from the day they joined", async () => {
    expect(meetings((await fetchCalendar(await feedOf(pupil))).text)).toHaveLength(20 + 1 + 120);
  });

  it("is not for people without a timetable of their own", async () => {
    await expectCode(createFeed(a, { requestKey: randomUUID() }), "forbidden");
  });

  it("answers every refusal with the same 404", async () => {
    const url = await feedOf(teacher);
    const none = await fetchCalendar(`https://tamdan.test/api/calendar/${"A".repeat(43)}.ics`);
    expect(none.status).toBe(404);
    const refused = async (address = url) => {
      const r = await fetchCalendar(address);
      expect([r.status, r.text, [...r.headers]]).toEqual([404, none.text, [...none.headers]]);
    };
    const works = async () => expect((await fetchCalendar(url)).status).toBe(200);
    await refused("https://tamdan.test/api/calendar/short.ics");
    await refused(url.replace(".ics", ""));
    await works();
    await setModules(a.institution.id, { integrations: false });
    await refused();
    await setModules(a.institution.id, { integrations: true });
    await onPlan(a, { modules: ["fees"] }, refused);
    await onPlan(a, { ended: true }, works); // read-only: still readable
    await systemQuery("update institutions set status='suspended' where id=$1", [a.institution.id]);
    await refused();
    await systemQuery("update institutions set status='active' where id=$1", [a.institution.id]);
    await works();
  });

  it("can be turned off, but not created, when the plan has ended", async () => {
    await feedOf(teacher);
    await onPlan(a, { ended: true }, async () => {
      const t = await fresh(teacher);
      await turnOffFeed(t);
      expect((await myFeed(t)).active).toBeNull();
      await expectCode(createFeed(t, { requestKey: randomUUID() }), "forbidden");
    });
  });

  it("ends when the assignment ends, and when the membership ends", async () => {
    const person = (await createEmployee(a, { employeeNumber: "E-2", displayName: "Short Stay", jobTitle: "Teacher", isEducator: true, campusIds: [campusId], email: "", startDate: addDays(a.today, -30) })).personId;
    await assignTeacher(a, { sectionId: otherSectionId, personId: person, startDate: addDays(a.today, -5) });
    const [assignment] = await systemQuery<{ id: string }>("select id from teaching_assignments where person_id=$1", [person]);
    const u = await join(a, "Short Stay", "teacher", person);
    const url = await feedOf(u);
    expect((await fetchCalendar(url)).status).toBe(200);
    await endTeachingAssignment(a, assignment.id, addDays(a.today, -1));
    expect((await fetchCalendar(url)).status).toBe(404);
    await assignTeacher(a, { sectionId: otherSectionId, personId: person, startDate: a.today });
    expect((await fetchCalendar(url)).status).toBe(200);
    await endMembership(a, (await fresh(u)).membershipId);
    expect((await fetchCalendar(url)).status).toBe(404);
  });

  it("stops a runaway calendar app", async () => {
    const url = await feedOf(teacher);
    await fetchCalendar(url);
    await systemQuery("update rate_limits set count=1000 where key like 'calendar:%'");
    expect((await fetchCalendar(url)).status).toBe(429);
  });
});

// ───────────────────────── Webhooks ─────────────────────────

describe("webhook events", () => {
  beforeEach(clearWebhooks);

  it("writes nothing without an endpoint that asked for the event", async () => {
    await addStudent();
    const e = await newEndpoint(a, ["payment.recorded"]);
    await addStudent();
    expect(await events()).toEqual([]);
    await updateEndpoint(a, { endpointId: e.id, name: "Receiver", eventTypes: ["student.created"] });
    await addStudent();
    expect(await events()).toHaveLength(1);
    await setEndpointStatus(a, { endpointId: e.id, status: "paused" });
    await addStudent();
    expect(await events()).toHaveLength(1);
    await addStudent(b);
    expect(await events(b.institution.id)).toEqual([]);
  });

  it("makes one event per action and one delivery per endpoint, with ids only", async () => {
    const one = await newEndpoint(a, ["student.created", "student.updated"]);
    const two = await newEndpoint(a, ["student.created"]);
    const id = await addStudent(a, { displayName: "Secret Name" });
    expect(await events()).toEqual([{ id: expect.any(String), type: "student.created", data: { student_id: id } }]);
    expect(await deliveries(one.id)).toHaveLength(1);
    expect(await deliveries(two.id)).toHaveLength(1);
    await updateStudent(a, id, { studentNumber: `U-${id.slice(0, 6)}`, displayName: "Other Name", campusId });
    const all = await events();
    expect(all.map((e) => e.type)).toEqual(["student.created", "student.updated"]);
    expect(JSON.stringify(all)).not.toContain("Name");
    const { deliveries: shown } = await getEndpoint(a, one.id);
    expect(JSON.parse(shown[0].payload)).toEqual({ id: all[1].id, type: "student.updated", created_at: expect.any(String), institution_id: a.institution.id, data: { student_id: id } });
  });

  it("writes no event when the work is rolled back", async () => {
    await newEndpoint(a);
    await expect(
      ctxTx(a, async (tx) => {
        await audit(tx, a.institution.id, "student.created", "person", learners[0], {});
        expect((await tx.query("select 1 from webhook_events")).rows).toHaveLength(1);
        throw new Error("undo");
      }),
    ).rejects.toThrow("undo");
    expect(await events()).toEqual([]);
  });

  it("never breaks the original action: module off, not in the plan, or a failing write", async () => {
    const e = await newEndpoint(a);
    await setModules(a.institution.id, { integrations: false });
    await addStudent(await fresh());
    await setModules(a.institution.id, { integrations: true });
    await onPlan(a, { modules: ["fees"] }, async () => {
      const ctx = await fresh();
      expect(await addStudent(ctx)).toBeTruthy();
      expect(await expectCode(newEndpoint(ctx), "forbidden")).toMatchObject({ messageKey: "error.planModule" });
      await expectCode(sendTestEvent(ctx, { endpointId: e.id, requestKey: randomUUID() }), "forbidden");
    });
    expect(await events()).toEqual([]);

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await systemQuery("alter table webhook_events add constraint broken check (type <> 'student.created')");
    try {
      const id = await addStudent();
      expect(await systemQuery("select 1 from student_profiles where person_id=$1", [id])).toHaveLength(1);
      expect(await systemQuery("select 1 from audit_events where action='student.created' and target_id=$1", [id])).toHaveLength(1);
      expect(log).toHaveBeenCalledOnce();
    } finally {
      await systemQuery("alter table webhook_events drop constraint broken");
      log.mockRestore();
    }
    expect(await events()).toEqual([]);
  });

  it("reports real attendance and class changes", async () => {
    await newEndpoint(a, [...WEBHOOK_EVENT_TYPES]);
    const t = await fresh(teacher);
    const [s] = await sessionsOn(t, addDays(t.today, -3), { mine: true });
    await submitRegister(t, { sessionId: s.id, baseVersion: 0, submitKey: randomUUID(), marks: learners.map((personId) => ({ personId, status: "present" })) });
    const extra = await createSection(a, { name: "Grade 9", kind: "homeroom", campusId });
    await archiveSection(a, extra.id);
    expect((await events()).map((e) => [e.type, e.data])).toEqual([
      ["attendance.submitted", { session_id: s.id, records: 7 }],
      ["class.created", { class_id: extra.id }],
      ["class.archived", { class_id: extra.id }],
    ]);
  });

  it("lets only ids and counts through, whatever an audit entry holds", () => {
    const id = randomUUID();
    expect(webhookEventFor("payment.recorded", id, { receiptNumber: "R-1", method: "cash", invoiceIds: [id], amount: 12.5 })).toEqual({ type: "payment.recorded", data: { payment_id: id, invoice_ids: [id] } });
    expect(webhookEventFor("enrollment.created", id, { sectionId: "Grade 7A of Dara" })).toEqual({ type: "enrollment.created", data: { student_id: id } });
    expect(webhookEventFor("student.status_withdrawn", id, { reason: "moved", from: "active" })).toEqual({ type: "student.status_changed", data: { student_id: id } });
    expect(webhookEventFor("invoice.batch_issued", id, { issued: 4, firstNumber: "INV-1" })).toEqual({ type: "invoice.batch_issued", data: { fee_plan_id: id, invoices: 4 } });
    for (const x of ["employee.hr_updated", "payroll.approved", "leave.approved", "toString", "api_key.created"]) expect(webhookEventFor(x, id, {})).toBeNull();
  });

  it("documents every event, and listens to actions that exist", () => {
    const doc = readFileSync("docs/API.md", "utf8");
    for (const e of [...WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT]) {
      expect(doc, e).toContain(`\`${e}\``);
      expect(messagesFor("en")[`integrations.event.${e}`], e).toBeTruthy();
    }
    const source = ["students", "employees", "academics", "attendance", "gradebook", "progression", "registration", "admissions", "fees", "payments"].map((f) => readFileSync(`src/server/services/${f}.ts`, "utf8")).join("\n");
    const mapped = [...readFileSync("src/lib/integrations.ts", "utf8").matchAll(/^ {2}"([a-z_.]+)": \{ type/gm)].map((m) => m[1]);
    expect(mapped.length).toBeGreaterThan(30);
    for (const m of mapped) expect(m.startsWith("student.status_") ? source.includes("`student.status_${") : source.includes(`"${m}"`), m).toBe(true);
  });
});

describe("webhook delivery", () => {
  let hook: { id: string; secret: string };
  /** Remembers what it was asked to send. */
  const recorder = (result: Awaited<ReturnType<WebhookSender["send"]>> = { outcome: "delivered", code: 204 }) => {
    const sent: OutgoingWebhook[] = [];
    return { sent, simulated: false, send: async (w: OutgoingWebhook) => (sent.push(w), result) } satisfies WebhookSender & { sent: OutgoingWebhook[] };
  };
  const run = (sender?: WebhookSender, now?: Date) => deliverWebhooks({ institutionId: a.institution.id, sender, now });
  const failFinally = async () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) await run(recorder({ outcome: "temporary", reason: "http_status", code: 500 }), later(1 + i * 3));
  };

  beforeEach(async () => {
    await clearWebhooks();
    hook = await newEndpoint(a);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("is simulated unless sending was switched on: delivered, marked simulated, nothing sent", async () => {
    expect(currentSender()).toBe(simulatedSender);
    vi.stubEnv("TAMDAN_WEBHOOKS_LIVE", "true");
    expect(currentSender().simulated).toBe(true);
    vi.stubEnv("TAMDAN_WEBHOOKS_LIVE", "1");
    expect(currentSender().simulated).toBe(false);
    vi.unstubAllEnvs();
    await addStudent();
    expect(await run()).toEqual({ delivered: 1, retrying: 0, failed: 0, cancelled: 0 });
    expect(await deliveries(hook.id)).toMatchObject([{ status: "delivered", simulated: true, attempts: 1, response_code: null }]);
    expect(await run()).toMatchObject({ delivered: 0 });
    // A reserved name that starts with "fail." lets the owner see a failure.
    expect(await simulatedSender.send({ url: "https://fail.receiver.example/", headers: {}, body: "" })).toEqual({ outcome: "temporary", reason: "simulated_failure" });
  });

  it("signs time and body, and the documented check accepts it", async () => {
    const student = await addStudent();
    const r = recorder();
    await run(r);
    const [w] = r.sent;
    const signature = w.headers["TamDan-Signature"];
    const [t, v1] = signature.split(",").map((x) => x.split("=")[1]);
    expect(v1).toBe(createHmac("sha256", hook.secret).update(`${t}.${w.body}`).digest("hex"));
    expect(JSON.parse(w.body)).toMatchObject({ type: "student.created", institution_id: a.institution.id, data: { student_id: student } });
    expect(w.headers["TamDan-Event"]).toBe("student.created");
    const source = /```js\r?\n([\s\S]+?)```/.exec(readFileSync("docs/API.md", "utf8"))![1];
    const check = new Function("require", `${source}; return isFromTamDan;`)(() => ({ createHmac, timingSafeEqual: (x: Buffer, y: Buffer) => x.equals(y) })) as (h: string, b: string, s: string) => boolean;
    expect(check(signature, w.body, hook.secret)).toBe(true);
    expect(check(signature, w.body + " ", hook.secret)).toBe(false);
    expect(check(signature, w.body, "whsec_other")).toBe(false);
    expect(check(signWebhook(hook.secret, 1000, w.body), w.body, hook.secret)).toBe(false); // too old
    expect((await getEndpoint(a, hook.id)).deliveries[0].payload).toBe(JSON.stringify(JSON.parse(w.body), null, 2));
  });

  it("tries five times with growing pauses under one id, then shows the failure; a person can retry", async () => {
    await addStudent();
    const [d] = await deliveries(hook.id);
    const bad = recorder({ outcome: "temporary", reason: "http_status", code: 503 });
    const start = Date.now() + 1000;
    for (const [i, minute] of [0, 1, 6, 36, 156].entries()) {
      if (i) expect(await run(bad, new Date(start + minute * 60_000 - 5000))).toMatchObject({ retrying: 0, failed: 0 }); // not yet due
      expect(await run(bad, new Date(start + minute * 60_000))).toMatchObject(i < 4 ? { retrying: 1 } : { failed: 1 });
    }
    expect(bad.sent).toHaveLength(MAX_ATTEMPTS);
    expect(new Set(bad.sent.map((w) => w.headers["TamDan-Delivery"]))).toEqual(new Set([d.id]));
    expect(await deliveries(hook.id)).toMatchObject([{ id: d.id, status: "failed", attempts: 5, reason: "http_status", response_code: 503 }]);
    expect(await run(bad, later(100))).toMatchObject({ failed: 0 });
    expect((await getEndpoint(a, hook.id, { show: "failed" })).total).toBe(1);

    expect(await retryDeliveries(a, { endpointId: hook.id, deliveryId: d.id })).toEqual({ queued: 1 });
    expect(await retryDeliveries(a, { endpointId: hook.id, deliveryId: d.id })).toEqual({ queued: 0 }); // pressed twice
    const good = recorder();
    await run(good, later(1));
    expect(good.sent[0].headers["TamDan-Delivery"]).toBe(d.id);
    expect(good.sent[0].body).toBe(bad.sent[0].body);
    expect(await deliveries(hook.id)).toMatchObject([{ status: "delivered", simulated: false, response_code: 204, reason: null }]);
    expect(await retryDeliveries(a, { endpointId: hook.id })).toEqual({ queued: 0 });
  });

  it("is claimed once by workers running together, and again after one stopped halfway", async () => {
    await addStudent();
    const r = recorder();
    await Promise.all([run(r), run(r), run(r)]);
    expect(r.sent).toHaveLength(1);
    await systemQuery("update webhook_deliveries set status='sending', delivered_at=null, lease_until=now() - interval '1 second'");
    await run(r);
    expect(r.sent).toHaveLength(2);
    expect(new Set(r.sent.map((w) => w.headers["TamDan-Delivery"])).size).toBe(1);
  });

  it("a sender that throws counts as a failed attempt", async () => {
    await addStudent();
    expect(await run({ simulated: false, send: () => Promise.reject(new Error("https://user:secret@host")) })).toMatchObject({ retrying: 1 });
    expect(await deliveries(hook.id)).toMatchObject([{ status: "queued", reason: "connection" }]);
  });

  it("pauses an endpoint after repeated final failures, and continues after resuming", async () => {
    for (let i = 0; i < PAUSE_AFTER_FAILURES - 1; i++) await addStudent();
    await failFinally();
    expect((await getEndpoint(a, hook.id)).endpoint).toMatchObject({ status: "active", failed: 4 });
    await addStudent();
    await failFinally();
    expect((await getEndpoint(a, hook.id)).endpoint).toMatchObject({ status: "paused", pause_reason: "repeated_failures", failed: 5 });
    expect(await systemQuery("select 1 from audit_events where action='webhook.auto_paused' and target_id=$1", [hook.id])).toHaveLength(1);
    await expectCode(retryDeliveries(a, { endpointId: hook.id }), "conflict");
    await setEndpointStatus(a, { endpointId: hook.id, status: "active" });
    expect(await retryDeliveries(a, { endpointId: hook.id })).toEqual({ queued: 5 });
    expect(await run(recorder(), later(1))).toMatchObject({ delivered: 5 });
  });

  it("a paused endpoint keeps waiting deliveries, a removed one cancels them", async () => {
    await addStudent();
    await setEndpointStatus(a, { endpointId: hook.id, status: "paused" });
    const r = recorder();
    await run(r, later(5));
    expect(await deliveries(hook.id)).toMatchObject([{ status: "queued", attempts: 0 }]);
    await setEndpointStatus(a, { endpointId: hook.id, status: "removed" });
    await run(r, later(5));
    expect(r.sent).toEqual([]);
    expect(await deliveries(hook.id)).toMatchObject([{ status: "cancelled", reason: "endpoint_removed" }]);
    for (const status of ["active", "paused"]) await expectCode(setEndpointStatus(a, { endpointId: hook.id, status }), "conflict");
  });

  it("sends nothing after the module left the plan; pausing and removing still work", async () => {
    await addStudent();
    const r = recorder();
    await onPlan(a, { modules: [], ended: true }, async () => {
      expect(await run(r)).toMatchObject({ cancelled: 1 });
      const ctx = await fresh();
      await setEndpointStatus(ctx, { endpointId: hook.id, status: "paused" });
      await expectCode(setEndpointStatus(ctx, { endpointId: hook.id, status: "active" }), "forbidden");
      await setEndpointStatus(ctx, { endpointId: hook.id, status: "removed" });
    });
    expect(r.sent).toEqual([]);
    expect(await deliveries(hook.id)).toMatchObject([{ status: "cancelled", reason: "module_off", attempts: 0 }]);
  });

  it("a test event holds no record and is sent once per press", async () => {
    const requestKey = randomUUID();
    await sendTestEvent(a, { endpointId: hook.id, requestKey });
    await sendTestEvent(a, { endpointId: hook.id, requestKey });
    const r = recorder();
    await run(r);
    expect(r.sent).toHaveLength(1);
    expect(JSON.parse(r.sent[0].body)).toMatchObject({ id: requestKey, type: "test.ping", data: {} });
  });

  it("makes one endpoint per request and shows the secret once", async () => {
    const input = { requestKey: randomUUID(), name: "Once", url: "https://receiver.example/once", eventTypes: ["student.created"] };
    const { id, secret } = await createEndpoint(a, input);
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    await expectCode(createEndpoint(a, input), "conflict");
    expect(JSON.stringify([await listEndpoints(a), await getEndpoint(a, id)])).not.toContain(secret);
    for (const bad of [{ eventTypes: [] }, { eventTypes: ["test.ping"] }, { url: "http://receiver.example/" }]) await expectCode(createEndpoint(a, { ...input, requestKey: randomUUID(), ...bad }), "validation");
  });
});

// ───────────────────────── Where a webhook may go ─────────────────────────

describe("webhook address rules", () => {
  it("allows public addresses only", () => {
    for (const ip of ["1.1.1.1", "8.8.8.8", "93.184.215.14", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "2606:4700:4700::1111", "2a00:1450:4001::200e"]) expect(isPublicAddress(ip), ip).toBe(true);
    const refused = [
      ["0.0.0.0", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.100.100.200", "127.0.0.1", "127.1.2.3", "168.63.129.16", "169.254.169.254", "172.16.0.1", "172.31.255.255"],
      ["192.0.0.192", "192.0.2.1", "192.168.1.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255"],
      ["::", "::1", "fe80::1", "fe80::1%eth0", "fc00::1", "fd00:ec2::254", "ff02::1", "2001:db8::1", "2001::1", "2002:7f00:1::1", "3fff::1"],
      ["::ffff:127.0.0.1", "::ffff:169.254.169.254", "::ffff:7f00:1", "::ffff:8.8.8.8", "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe"],
      ["", "localhost", "127.1", "0x7f000001", "1.1.1.1.example", "1.1.1.1 "],
    ].flat();
    for (const ip of refused) expect(isPublicAddress(ip), ip).toBe(false);
  });
  it("allows https host names on the standard port only", () => {
    for (const u of ["https://receiver.example/hook", "https://receiver.example:443/hook?a=b", "https://a.b-c.example"]) expect("url" in checkWebhookUrl(u), u).toBe(true);
    const refused = [
      ["http://receiver.example/", "ftp://receiver.example/", "javascript:alert(1)", "receiver.example", ""],
      ["https://user@receiver.example/", "https://user:pw@receiver.example/", "https://receiver.example:8443/", "https://receiver.example/#x"],
      ["https://localhost/", "https://localhost./", "https://app.localhost/", "https://intranet/", "https://db.internal/", "https://nas.local/", "https://metadata.google.internal./"],
      ["https://127.0.0.1/", "https://127.1/", "https://2130706433/", "https://0x7f.0.0.1/", "https://0177.0.0.1/", "https://8.8.8.8/", "https://[::1]/", "https://[::ffff:127.0.0.1]/"],
    ].flat();
    for (const u of refused) expect("error" in checkWebhookUrl(u), u).toBe(true);
  });
});

describe("HTTPS sender (stand-ins only, no network)", () => {
  type Reply = { status: number } | "error" | "silent";
  function stub(addresses: { address: string; family: number }[] | Error, reply: Reply = { status: 200 }, timeoutMs = 200) {
    const requests: any[] = [];
    const resolved: string[] = [];
    const sender = createHttpsSender({
      timeoutMs,
      resolve: async (h) => {
        resolved.push(h);
        if (addresses instanceof Error) throw addresses;
        return addresses;
      },
      request: ((opts: any, cb: (res: any) => void) => {
        const req: any = new EventEmitter();
        req.end = (body: string) => {
          const res: any = new EventEmitter();
          res.destroy = () => {
            res.destroyed = true;
          };
          requests.push({ ...opts, body, res });
          if (reply === "error") queueMicrotask(() => req.emit("error", new Error("reset")));
          else if (reply !== "silent")
            queueMicrotask(() => {
              res.statusCode = reply.status;
              cb(res);
              for (let i = 0; i < 40 && !res.destroyed; i++) res.emit("data", Buffer.alloc(1024));
              res.emit("close");
            });
        };
        return req;
      }) as any,
    });
    return { requests, resolved, send: (url = "https://receiver.example/hook?x=1") => sender.send({ url, headers: { "TamDan-Event": "test.ping" }, body: '{"name":"ក"}' }) };
  }
  const PUBLIC = { address: "93.184.215.14", family: 4 };

  it("connects to the address it checked, whatever DNS says later", async () => {
    const s = stub([{ address: "2606:4700:4700::1111", family: 6 }, PUBLIC]);
    expect(await s.send()).toEqual({ outcome: "delivered", code: 200 });
    expect(s.resolved).toEqual(["receiver.example"]); // asked once
    const [r] = s.requests;
    expect(r).toMatchObject({ host: "receiver.example", servername: "receiver.example", port: 443, method: "POST", path: "/hook?x=1", rejectUnauthorized: true, agent: false });
    expect(r.headers["Content-Length"]).toBe(String(Buffer.byteLength('{"name":"ក"}')));
    const answers: unknown[] = [];
    r.lookup("receiver.example", {}, (...x: unknown[]) => answers.push(x));
    r.lookup("receiver.example", { all: true }, (...x: unknown[]) => answers.push(x));
    expect(answers).toEqual([[null, PUBLIC.address, 4], [null, [PUBLIC]]]);
    expect(r.res.destroyed).toBe(true); // a long answer is cut off
  });
  it("refuses a name with any private address, without connecting", async () => {
    for (const address of ["127.0.0.1", "169.254.169.254", "10.1.2.3", "::1", "::ffff:10.0.0.1", "fd00:ec2::254"]) {
      const s = stub([PUBLIC, { address, family: address.includes(":") ? 6 : 4 }]);
      expect(await s.send()).toEqual({ outcome: "permanent", reason: "address_not_allowed" });
      expect(s.requests).toEqual([]);
    }
    const s = stub([PUBLIC]);
    for (const u of ["https://127.0.0.1/", "http://receiver.example/"]) expect(await s.send(u)).toEqual({ outcome: "permanent", reason: "address_not_allowed" });
    expect([s.resolved, s.requests]).toEqual([[], []]);
  });
  it("does not follow redirects, and names every kind of failure", async () => {
    const r = stub([PUBLIC], { status: 302 });
    expect(await r.send()).toEqual({ outcome: "temporary", reason: "redirect", code: 302 });
    expect(r.requests).toHaveLength(1);
    expect(await stub([PUBLIC], { status: 500 }).send()).toEqual({ outcome: "temporary", reason: "http_status", code: 500 });
    expect(await stub([PUBLIC], "error").send()).toEqual({ outcome: "temporary", reason: "connection" });
    expect(await stub([PUBLIC], "silent", 30).send()).toEqual({ outcome: "temporary", reason: "timeout" });
    expect(await stub(new Error("ENOTFOUND")).send()).toEqual({ outcome: "temporary", reason: "dns" });
    expect(await stub([]).send()).toEqual({ outcome: "temporary", reason: "dns" });
  });
});

// ───────────────────────── Texts and demo data ─────────────────────────

describe("texts and demo data", () => {
  it("has a Khmer draft with the same placeholders for every text", () => {
    const flat = (o: object, p = ""): [string, string][] => Object.entries(o).flatMap(([k, v]) => (k.startsWith("_") ? [] : typeof v === "object" ? flat(v, `${p}${k}.`) : [[p + k, v as string]]));
    const K = new Map(flat(km));
    const E = flat(en);
    expect([...K.keys()].sort()).toEqual(E.map(([k]) => k).sort());
    const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const [k, v] of E) expect(marks(K.get(k)!), k).toEqual(marks(v));
    for (const g of Object.keys(WEBHOOK_EVENT_GROUPS)) expect(messagesFor("en")[`integrations.eventGroup.${g}`]).toBeTruthy();
  });

  it("uses only texts that exist", () => {
    const M = messagesFor("en");
    const pages = ["page.tsx", "parts.tsx", "client.tsx", "keys/new/page.tsx", "webhooks/new/page.tsx", "webhooks/[id]/page.tsx", "calendar/page.tsx", "api/page.tsx"].map((f) => `src/app/w/[slug]/integrations/${f}`);
    const services = ["integrations", "calendar-feed", "webhook-sender"].map((f) => `src/server/services/${f}.ts`);
    for (const f of [...pages, ...services])
      for (const m of readFileSync(f, "utf8").matchAll(/"(integrations\.[a-zA-Z0-9.]*[a-zA-Z0-9])"/g)) if (m[1] !== "integrations.manage") expect(M[m[1]], `${f}: ${m[1]}`).toBeTruthy();
  });

  it("seeds a revoked key, a calendar address and simulated deliveries, once", async () => {
    await clearWebhooks();
    await systemQuery("delete from api_key_usage");
    await systemQuery("delete from api_keys");
    await turnOffFeed(await fresh(teacher));
    const ids = { owner: await fresh(), teacher: await fresh(teacher) };
    await seedIntegrations(ids);
    await seedIntegrations(ids);
    expect(await listApiKeys(a)).toMatchObject([{ state: "revoked" }]);
    const [e] = await listEndpoints(a);
    expect(e).toMatchObject({ status: "active", failed: 1, waiting: 0, delivered: 3 });
    expect(new URL(e.url).hostname).toMatch(/\.example$/);
    expect((await deliveries(e.id)).every((d) => d.simulated)).toBe(true);
    expect((await myFeed(ids.teacher)).active).not.toBeNull();
  });
});
