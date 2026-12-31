// The blue tick. An owner sends the registration number and a photo of the document; the platform
// operator compares them with the institution's name and confirms the contact details.
//
// Rules:
//  - The tick says who the institution is, not how good it is, and no plan includes it.
//  - It belongs to the name that was checked (institution_verified_at in migration 0014).
//  - The photo is seen by the operator only and deleted with the decision, whatever that is.
import { z } from "zod";
import { one, systemQuery, systemTx, type Queryable } from "../db";
import { conflict, forbidden, invalid, notFound, zodFields } from "../errors";
import { readStored, removeFiles, withFiles } from "../files";
import { assertCan, ctxTx, type WorkspaceCtx } from "../access/context";
import { cleanJpeg } from "../jpeg";
import { audit } from "./audit";
import { assertOperator } from "../access/operator";
import { mailOwners } from "./subscriptions";
import type { UserRow } from "./accounts";

export const MAX_DOCUMENT_BYTES = 2_000_000; // matches the check in migration 0014

export interface Verification {
  id: string;
  institution_name: string;
  registration_number: string;
  issuer: string;
  contact: string;
  status: "open" | "verified" | "declined" | "withdrawn" | "removed" | "replaced";
  reply: string | null;
  created_at: Date;
  decided_at: Date | null;
}
const COLUMNS = ["id", "institution_name", "registration_number", "issuer", "contact", "status", "reply", "created_at", "decided_at"];
const columns = (alias: string) => COLUMNS.map((c) => `${alias}.${c}`).join(", ");
const uuid = (id: unknown): string => {
  const r = z.string().uuid().safeParse(id);
  if (!r.success) throw notFound();
  return r.data;
};

const documentKey = async (tx: Queryable, id: unknown) =>
  (await one<{ k: string | null }>(tx, "select document_key as k from institution_verifications where id=$1 for update", [uuid(id)]))?.k ?? null;

// ───────────── The institution's side ─────────────

/** The request that matters now: the one waiting, otherwise the newest answer. */
export async function verificationState(ctx: WorkspaceCtx): Promise<Verification | null> {
  assertCan(ctx, "institution.manage");
  return ctxTx(ctx, (tx) =>
    one<Verification>(
      tx,
      `select ${columns("v")} from institution_verifications v where v.status in ('open','verified','declined','removed')
        order by v.status = 'open' desc, coalesce(v.removed_at, v.decided_at, v.created_at) desc limit 1`,
    ),
  );
}

const requestSchema = z.object({
  registrationNumber: z.string().trim().min(2, "v.required").max(80),
  issuer: z.string().trim().min(2, "v.required").max(120),
  contact: z.string().trim().min(5, "v.required").max(160),
});

export async function requestVerification(ctx: WorkspaceCtx, input: unknown, photo: Uint8Array | null): Promise<{ id: string }> {
  assertCan(ctx, "ownership.manage");
  const r = requestSchema.safeParse(input);
  const jpeg = photo && photo.length <= MAX_DOCUMENT_BYTES ? cleanJpeg(photo) : null;
  const badPhoto: Record<string, string> = jpeg ? {} : { document: photo?.length ? "verification.error.photo" : "verification.error.noPhoto" };
  if (!r.success || !jpeg) throw invalid({ ...(r.success ? {} : zodFields(r.error.issues)), ...badPhoto });
  const d = r.data;
  return withFiles(ctx.institution.id, [jpeg.data], ([stored]) => systemTx(async (tx) => {
    const i = (await one<{ name: string; verified: boolean }>(tx, "select name, institution_verified_at(id) is not null as verified from institutions where id=$1 for update", [ctx.institution.id]))!;
    if (i.verified) throw conflict("verification.error.already");
    if (await one(tx, "select 1 from institution_verifications where institution_id=$1 and status='open'", [ctx.institution.id])) throw conflict("verification.error.waiting");
    const row = (await one<{ id: string }>(
      tx,
      `insert into institution_verifications (institution_id, institution_name, registration_number, issuer, contact, document, document_key, requested_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [ctx.institution.id, i.name, d.registrationNumber, d.issuer, d.contact, stored.data, stored.key, ctx.user.id],
    ))!;
    await audit(tx, ctx.institution.id, "verification.requested", "verification", row.id, {}, ctx.user.id);
    return row;
  }));
}

export async function withdrawVerification(ctx: WorkspaceCtx, id: string) {
  assertCan(ctx, "ownership.manage");
  const key = await systemTx(async (tx) => {
    const key = await documentKey(tx, id);
    const r = await one(
      tx,
      "update institution_verifications set status='withdrawn', document=null, document_key=null, decided_at=now(), decided_by=$3 where id=$1 and institution_id=$2 and status='open' returning id",
      [uuid(id), ctx.institution.id, ctx.user.id],
    );
    if (!r) throw conflict("verification.error.closed");
    await audit(tx, ctx.institution.id, "verification.withdrawn", "verification", id, {}, ctx.user.id);
    return key;
  });
  await removeFiles([key]);
}

// ───────────── The platform operator's side ─────────────


export interface OperatorVerification extends Verification {
  institution_id: string;
  current_name: string;
  slug: string;
  type: string;
  country: string;
  is_demo: boolean;
}
const OPERATOR_SQL = `select ${columns("v")}, v.institution_id, i.name as current_name, i.slug, i.type, i.country, i.is_demo
  from institution_verifications v join institutions i on i.id = v.institution_id`;

/** Requests waiting for an answer, oldest first. */
export async function openVerifications(user: UserRow | null): Promise<OperatorVerification[]> {
  assertOperator(user);
  return systemQuery(`${OPERATOR_SQL} where v.status='open' order by v.created_at`);
}

export async function countOpenVerifications(user: UserRow | null): Promise<number> {
  assertOperator(user);
  return (await systemQuery<{ n: number }>("select count(*)::int as n from institution_verifications where status='open'"))[0].n;
}

/** Institutions that were verified, also those whose tick is hidden because the name changed. */
export async function verifiedInstitutions(user: UserRow | null): Promise<OperatorVerification[]> {
  assertOperator(user);
  return systemQuery(`${OPERATOR_SQL} where v.status='verified' order by v.decided_at desc limit 200`);
}

export async function verificationDocument(user: UserRow | null, id: string): Promise<Uint8Array> {
  assertOperator(user);
  const [r] = await systemQuery<{ data: Uint8Array | null; file_key: string | null }>("select document as data, document_key as file_key from institution_verifications where id=$1 and status='open'", [uuid(id)]);
  if (!r) throw notFound();
  return readStored(r);
}

async function lockRequest(tx: Queryable, id: unknown, status: "open" | "verified") {
  const r = await one<{ id: string; institution_id: string; same_name: boolean }>(
    tx,
    `select v.id, v.institution_id, v.institution_name = i.name as same_name from institution_verifications v join institutions i on i.id=v.institution_id
      where v.id=$1 and v.status=$2 for update of v`,
    [uuid(id), status],
  );
  if (!r) throw conflict("verification.error.closed");
  return r;
}

/** Give the tick. Both checks are the operator's own statement; TamDan can't make them. */
export async function verifyInstitution(user: UserRow | null, input: { id: unknown; documentChecked: boolean; contactChecked: boolean }) {
  assertOperator(user);
  if (!input.documentChecked || !input.contactChecked) throw conflict("verification.error.bothChecks");
  const key = await systemTx(async (tx) => {
    const v = await lockRequest(tx, input.id, "open");
    const key = await documentKey(tx, v.id);
    if (!v.same_name) throw conflict("verification.error.renamed");
    await tx.query("update institution_verifications set status='replaced' where institution_id=$1 and status='verified'", [v.institution_id]);
    await tx.query("update institution_verifications set status='verified', document=null, document_key=null, decided_at=now(), decided_by=$2 where id=$1", [v.id, user.id]);
    await audit(tx, v.institution_id, "verification.verified", "verification", v.id, {}, user.id);
    await mailOwners(tx, v.institution_id, "mail.verified", "settings");
    return key;
  });
  await removeFiles([key]);
}

const reasonOf = (reason: unknown): string => {
  const r = z.string().trim().min(3).max(300).safeParse(reason);
  if (!r.success) throw invalid({ reason: "v.required" });
  return r.data;
};

export async function declineVerification(user: UserRow | null, input: { id: unknown; reason: unknown }) {
  assertOperator(user);
  const reason = reasonOf(input.reason);
  const key = await systemTx(async (tx) => {
    const v = await lockRequest(tx, input.id, "open");
    const key = await documentKey(tx, v.id);
    await tx.query("update institution_verifications set status='declined', reply=$2, document=null, document_key=null, decided_at=now(), decided_by=$3 where id=$1", [v.id, reason, user.id]);
    await audit(tx, v.institution_id, "verification.declined", "verification", v.id, {}, user.id);
    await mailOwners(tx, v.institution_id, "mail.verificationAnswer", "settings");
    return key;
  });
  await removeFiles([key]);
}

/** Take the tick away, for example when a licence ended. */
export async function removeVerification(user: UserRow | null, input: { id: unknown; reason: unknown }) {
  assertOperator(user);
  const reason = reasonOf(input.reason);
  await systemTx(async (tx) => {
    const v = await lockRequest(tx, input.id, "verified");
    await tx.query("update institution_verifications set status='removed', reply=$2, removed_at=now(), decided_by=$3 where id=$1", [v.id, reason, user.id]);
    await audit(tx, v.institution_id, "verification.removed", "verification", v.id, {}, user.id);
    await mailOwners(tx, v.institution_id, "mail.verificationAnswer", "settings");
  });
}
