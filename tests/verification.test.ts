// The blue tick: asked for by an owner, given by the operator, tied to the name that was checked.
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { systemQuery } from "@/server/db";
import { ctxTx, type WorkspaceCtx } from "@/server/access/context";
import type { UserRow } from "@/server/services/accounts";
import { acceptInvitation, createInvitation, previewInvitation } from "@/server/services/invitations";
import {
  countOpenVerifications, declineVerification, MAX_DOCUMENT_BYTES, openVerifications, removeVerification, requestVerification,
  verificationDocument, verificationState, verifiedInstitutions, verifyInstitution, withdrawVerification,
} from "@/server/services/verification";
import { verifiedKind } from "@/lib/verified";
import { ctxFor, expectCode, freshDb, makeInstitution, makeUser, tokenOf } from "./helpers";

const photo = new Uint8Array(readFileSync("src/server/dev/photos/demo-document.jpg"));
const form = { registrationNumber: "DEMO-1234", issuer: "Demo Office", contact: "office@example.test" };
let owner: UserRow;
let operator: UserRow;
let a: WorkspaceCtx;
let b: WorkspaceCtx;
let n = 0;

const since = async (ctx: WorkspaceCtx) => (await ctxFor(owner, ctx.institution.slug)).institution.verified_at;
const rename = (ctx: WorkspaceCtx, name: string) => systemQuery("update institutions set name=$2 where id=$1", [ctx.institution.id, name]);
const documents = async (ctx: WorkspaceCtx) => (await systemQuery<{ n: number }>("select count(document)::int as n from institution_verifications where institution_id=$1", [ctx.institution.id]))[0].n;
const verify = (id: string) => verifyInstitution(operator, { id, documentChecked: true, contactChecked: true });
const mails = (ctx: WorkspaceCtx, key: string) => systemQuery("select 1 from dev_outbox where subject=$1 and link like $2", [`mail.${key}.subject`, `%/w/${ctx.institution.slug}/settings%`]);

async function join(ctx: WorkspaceCtx, name: string, role: string) {
  const u = await makeUser(name);
  const inv = await createInvitation(ctx, { email: u.email, displayName: name, role });
  await acceptInvitation(u, tokenOf(inv.link));
  return ctxFor(u, ctx.institution.slug);
}

beforeAll(async () => {
  await freshDb();
  owner = await makeUser("Tick Owner");
  operator = await makeUser("Tick Operator");
  await systemQuery("update users set is_platform_operator=true where id=$1", [operator.id]);
  operator = { ...operator, is_platform_operator: true };
});
beforeEach(async () => {
  const [x, y] = [`tick-${++n}`, `plain-${n}`];
  await makeInstitution(owner, x);
  await makeInstitution(owner, y);
  a = await ctxFor(owner, x);
  b = await ctxFor(owner, y);
});

describe("asking for the tick", () => {
  it("goes from a request to a tick that also shows in an invitation", async () => {
    const { id } = await requestVerification(a, form, photo);
    expect(await since(a)).toBeNull();
    expect(await verificationState(a)).toMatchObject({ id, status: "open", registration_number: "DEMO-1234" });
    expect((await openVerifications(operator)).find((v) => v.id === id)).toMatchObject({ institution_name: a.institution.name, contact: form.contact });
    expect((await verificationDocument(operator, id)).length).toBeGreaterThan(1000);
    const waiting = await countOpenVerifications(operator);

    await verify(id);
    expect(await since(a)).toBeInstanceOf(Date);
    expect(await since(b)).toBeNull();
    expect(await countOpenVerifications(operator)).toBe(waiting - 1);
    expect((await verifiedInstitutions(operator)).some((v) => v.id === id)).toBe(true);
    expect(await mails(a, "verified")).toHaveLength(1);
    const u = await makeUser("Invited Teacher");
    for (const [ctx, shown] of [[a, true], [b, false]] as const) {
      const inv = await createInvitation(ctx, { email: u.email, displayName: "Invited", role: "teacher" });
      const p = await previewInvitation(tokenOf(inv.link));
      expect("institution" in p && !!p.institution.verified_at).toBe(shown);
    }
    await expectCode(requestVerification(a, form, photo), "conflict"); // already verified
  });

  it("is for the owner only, with one request at a time", async () => {
    const director = await join(a, "Tick Director", "director");
    const teacher = await join(a, "Tick Teacher", "teacher");
    for (const ctx of [director, teacher]) await expectCode(requestVerification(ctx, form, photo), "forbidden");
    for (const ctx of [director, teacher]) await expectCode(verificationState(ctx), "forbidden");
    const { id } = await requestVerification(a, form, photo);
    await expectCode(requestVerification(a, form, photo), "conflict");
    await expectCode(withdrawVerification(director, id), "forbidden");
    await expectCode(withdrawVerification(b, id), "conflict"); // another institution's request
    await withdrawVerification(a, id);
    expect(await verificationState(a)).toBeNull();
    await expectCode(verify(id), "conflict");
    await requestVerification(a, form, photo);
  });

  it("needs every answer and a real JPEG", async () => {
    const none = (await expectCode(requestVerification(a, { registrationNumber: "", issuer: "", contact: "" }, null), "validation")) as { fields: Record<string, string> };
    expect(Object.keys(none.fields).sort()).toEqual(["contact", "document", "issuer", "registrationNumber"]);
    expect(none.fields.document).toBe("verification.error.noPhoto");
    const big = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
    big.set(photo);
    for (const bad of [new TextEncoder().encode("<svg onload=alert(1)>"), big]) {
      const e = (await expectCode(requestVerification(a, form, bad), "validation")) as { fields: Record<string, string> };
      expect(e.fields).toEqual({ document: "verification.error.photo" });
    }
  });
});

describe("deciding", () => {
  it("is for the platform operator only", async () => {
    const { id } = await requestVerification(a, form, photo);
    const all = { id, documentChecked: true, contactChecked: true };
    for (const u of [owner, null]) {
      await expectCode(openVerifications(u), "forbidden");
      await expectCode(verifiedInstitutions(u), "forbidden");
      await expectCode(verificationDocument(u, id), "forbidden");
      await expectCode(verifyInstitution(u, all), "forbidden");
      await expectCode(declineVerification(u, { id, reason: "No reason" }), "forbidden");
      await expectCode(removeVerification(u, { id, reason: "No reason" }), "forbidden");
    }
    await expectCode(verifyInstitution(operator, { ...all, contactChecked: false }), "conflict");
    await expectCode(verifyInstitution(operator, { ...all, documentChecked: false }), "conflict");
    expect(await since(a)).toBeNull();
  });

  it("deletes the photo, whatever the decision is", async () => {
    const first = await requestVerification(a, form, photo);
    expect(await documents(a)).toBe(1);
    await withdrawVerification(a, first.id);
    expect(await documents(a)).toBe(0);
    const second = await requestVerification(a, form, photo);
    await expectCode(declineVerification(operator, { id: second.id, reason: "" }), "validation");
    await declineVerification(operator, { id: second.id, reason: "The photo is not readable" });
    expect(await verificationState(a)).toMatchObject({ status: "declined", reply: "The photo is not readable" });
    expect(await documents(a)).toBe(0);
    const third = await requestVerification(a, form, photo);
    await verify(third.id);
    expect(await documents(a)).toBe(0);
    await expectCode(verificationDocument(operator, third.id), "not_found");
    await removeVerification(operator, { id: third.id, reason: "The licence has ended" });
    expect(await since(a)).toBeNull();
    expect(await verificationState(a)).toMatchObject({ status: "removed", reply: "The licence has ended" });
    expect(await mails(a, "verificationAnswer")).toHaveLength(2);
    await requestVerification(a, form, photo); // may ask again
  });
});

describe("the checked name", () => {
  it("carries the tick: another name hides it, a new check brings it back", async () => {
    const name = a.institution.name;
    await verify((await requestVerification(a, form, photo)).id);
    await rename(a, "Royal Academy of Everything");
    expect(await since(a)).toBeNull();
    expect(await verificationState(a)).toMatchObject({ status: "verified", institution_name: name });
    await rename(a, name);
    expect(await since(a)).toBeInstanceOf(Date);

    await rename(a, "Second Name School");
    const again = await requestVerification(a, form, photo);
    await rename(a, "Third Name School"); // changed after asking: the operator can't verify what was not shown
    await expectCode(verify(again.id), "conflict");
    await rename(a, "Second Name School");
    await verify(again.id);
    expect(await since(a)).toBeInstanceOf(Date);
    await rename(a, name); // the old check was replaced
    expect(await since(a)).toBeNull();
  });
});

describe("the database", () => {
  it("shows a workspace only its own requests, never the photo, and lets it change nothing", async () => {
    await requestVerification(a, form, photo);
    const q = (ctx: WorkspaceCtx, sql: string) => ctxTx(ctx, async (tx) => (await tx.query(sql)).rows);
    expect(await q(a, "select id from institution_verifications")).toHaveLength(1);
    expect(await q(b, "select id from institution_verifications")).toEqual([]);
    for (const sql of [
      "select document from institution_verifications",
      "update institution_verifications set status='verified', document=null, decided_at=now()",
      "delete from institution_verifications",
      "insert into institution_verifications (institution_id, institution_name, registration_number, issuer, contact, status, decided_at) values (app_institution_id(), 'x', '12', '12', '12345', 'verified', now())",
    ])
      await expect(q(a, sql)).rejects.toThrow(/permission denied/);
  });
});

it("names the tick after the kind of institution", () => {
  expect(["school", "university", "language", "something"].map(verifiedKind)).toEqual(["school", "university", "center", "institution"]);
});
