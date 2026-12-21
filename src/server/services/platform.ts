// TamDan platform console (spec section 4: platform operator). Operators manage institution
// status and see service health. They get NO routine access to student or employee records:
// only institution metadata and membership counts are returned here.
import { systemQuery, systemTx, one } from "../db";
import { AppError, forbidden, notFound } from "../errors";
import { audit } from "./audit";
import type { UserRow } from "./accounts";

function assertOperator(user: UserRow | null): asserts user is UserRow {
  if (!user?.is_platform_operator) throw forbidden();
}

export async function operatorInstitutions(user: UserRow | null) {
  assertOperator(user);
  return systemQuery<{ id: string; name: string; slug: string; type: string; status: string; is_demo: boolean; created_at: Date; members: number; setup_completed_at: Date | null }>(
    `select i.id, i.name, i.slug, i.type, i.status, i.is_demo, i.created_at, i.setup_completed_at,
            (select count(*)::int from memberships m where m.institution_id=i.id and m.status='active') as members
       from institutions i order by i.created_at desc limit 500`,
  );
}

export async function setInstitutionStatus(user: UserRow | null, institutionId: string, status: "active" | "suspended") {
  assertOperator(user);
  await systemTx(async (tx) => {
    const r = await one(tx, "update institutions set status=$2 where id=$1 returning id", [institutionId, status]);
    if (!r) throw notFound();
    await audit(tx, institutionId, `platform.institution_${status}`, "institution", institutionId, {}, user.id);
  });
}

export async function serviceHealth(user: UserRow | null) {
  assertOperator(user);
  const t0 = Date.now();
  const [r] = await systemQuery<{ now: Date; migrations: number }>("select now(), (select count(*)::int from schema_migrations) as migrations");
  if (!r) throw new AppError("conflict", "error.unexpected");
  return { dbLatencyMs: Date.now() - t0, migrations: r.migrations, engine: process.env.DATABASE_URL ? "postgres" : "pglite" };
}
