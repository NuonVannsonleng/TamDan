// Shared helpers for the acceptance suites (spec section 9). Every suite runs against its own
// in-memory database and fixed dates so results are deterministic.
import { systemQuery } from "@/server/db";
import { getUser, type UserRow } from "@/server/services/accounts";
import { loadWorkspaceCtx, type WorkspaceCtx } from "@/server/access/context";
import { DEMO_EMAIL_DOMAIN } from "@/server/dev/seed";

/** Fixed "today" for the demo: Monday 21 December 2026 (Asia/Phnom_Penh). */
export const TODAY = "2026-12-21";

export async function demoUser(local: string): Promise<UserRow> {
  const [u] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [`${local}@${DEMO_EMAIL_DOMAIN}`]);
  if (!u) throw new Error(`no demo user ${local}`);
  return (await getUser(u.id))!;
}

export async function demoCtx(local: string, slug: string, today = TODAY): Promise<WorkspaceCtx> {
  const u = await demoUser(local);
  const ctx = await loadWorkspaceCtx(u, slug, { today });
  if (!ctx) throw new Error(`${local} has no access to ${slug}`);
  return ctx;
}

export async function personByNumber(slug: string, studentNumber: string): Promise<string> {
  const [r] = await systemQuery<{ person_id: string }>(
    "select sp.person_id from student_profiles sp join institutions i on i.id=sp.institution_id where i.slug=$1 and sp.student_number=$2",
    [slug, studentNumber],
  );
  if (!r) throw new Error(`no ${studentNumber} in ${slug}`);
  return r.person_id;
}

export async function sectionByName(slug: string, name: string): Promise<string> {
  const [r] = await systemQuery<{ id: string }>("select s.id from sections s join institutions i on i.id=s.institution_id where i.slug=$1 and s.name=$2", [slug, name]);
  if (!r) throw new Error(`no section ${name} in ${slug}`);
  return r.id;
}

/** Run a call and return its AppError code, or "ok". */
export async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? `throw:${(e as Error).message}`;
  }
}

import { freshDb } from "../helpers";
import { seedDemo } from "@/server/dev/seed";
import { sessionsOn } from "@/server/services/attendance";
import { can } from "@/server/access/context";

/** Fresh in-memory database with the demo institutions seeded for TODAY. */
export async function seeded() {
  await freshDb();
  await seedDemo({ today: TODAY });
}

/** The session of a section on a date, as the caller sees it. */
export async function sessionOf(ctx: WorkspaceCtx, sectionName: string, date = ctx.today) {
  const list = await sessionsOn(ctx, date, { mine: !can(ctx, "attendance.view") });
  const s = list.find((x) => x.section_name === sectionName);
  if (!s) throw new Error(`no ${sectionName} session on ${date} for ${ctx.user.email}`);
  return s;
}
