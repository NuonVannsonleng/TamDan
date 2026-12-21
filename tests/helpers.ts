import { resetDbForTests, systemQuery } from "@/server/db";
import { signUp, getUser, type UserRow } from "@/server/services/accounts";
import { loadWorkspaceCtx, type WorkspaceCtx } from "@/server/access/context";
import { createInstitution } from "@/server/services/institutions";
import { randomUUID } from "node:crypto";

export async function freshDb() {
  await resetDbForTests();
}

let n = 0;
export async function makeUser(name: string, email?: string, verified = true): Promise<UserRow> {
  const addr = email ?? `${name.toLowerCase().replace(/\W+/g, ".")}.${++n}@example.test`;
  await signUp({ displayName: name, email: addr, password: "correct-horse-battery" }, `ip-${randomUUID()}`);
  const [u] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [addr.toLowerCase()]);
  if (verified) await systemQuery("update users set email_verified_at=now() where id=$1", [u.id]);
  return (await getUser(u.id))!;
}

export async function ctxFor(user: UserRow, slug: string, today?: string): Promise<WorkspaceCtx> {
  const u = (await getUser(user.id))!;
  const ctx = await loadWorkspaceCtx(u, slug, { today });
  if (!ctx) throw new Error(`no workspace access for ${u.email} in ${slug}`);
  return ctx;
}

export async function tryCtx(user: UserRow, slug: string, today?: string) {
  const u = (await getUser(user.id))!;
  return loadWorkspaceCtx(u, slug, { today });
}

export async function makeInstitution(owner: UserRow, slug: string, type = "school", name?: string) {
  return createInstitution(owner, {
    name: name ?? `Test ${slug}`,
    type,
    country: "Cambodia",
    language: "en",
    timezone: "Asia/Phnom_Penh",
    currency: "USD",
    slug,
    creationKey: `key-${slug}-${randomUUID()}`,
  });
}

/** Extract the raw token from the latest invitation link sent to an address (local test inbox). */
export async function latestLinkTo(email: string): Promise<string> {
  const [m] = await systemQuery<{ link: string }>(
    "select link from dev_outbox where to_email=$1 and link is not null order by created_at desc limit 1",
    [email.toLowerCase()],
  );
  return m.link;
}
export const tokenOf = (link: string) => link.split("/").pop()!.split("token=").pop()!;

export async function expectCode(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e) {
    const c = (e as { code?: string }).code;
    if (c === code) return e;
    throw new Error(`expected error code ${code}, got ${c ?? (e as Error).message}`);
  }
  throw new Error(`expected error code ${code}, but call succeeded`);
}
