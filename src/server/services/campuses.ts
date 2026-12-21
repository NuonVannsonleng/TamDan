import { z } from "zod";
import { many, one } from "../db";
import { invalid, zodFields, isUniqueViolation } from "../errors";
import { assertCan, ctxTx, type WorkspaceCtx } from "../access/context";
import { audit } from "./audit";

export interface CampusRow {
  id: string;
  name: string;
  is_default: boolean;
}

/** All campuses of the institution (names are not sensitive; used for filters and pickers). */
export async function listCampuses(ctx: WorkspaceCtx): Promise<CampusRow[]> {
  return ctxTx(ctx, (tx) => many<CampusRow>(tx, "select id, name, is_default from campuses where archived_at is null order by is_default desc, name"));
}

const nameSchema = z.string().trim().min(1, "v.required").max(80);

export async function addCampus(ctx: WorkspaceCtx, name: string) {
  assertCan(ctx, "institution.manage");
  const r = nameSchema.safeParse(name);
  if (!r.success) throw invalid({ name: zodFields(r.error.issues)._ ?? "v.required" });
  return ctxTx(ctx, async (tx) => {
    const c = await one<{ id: string }>(tx, "insert into campuses (institution_id, name) values ($1,$2) returning id", [ctx.institution.id, r.data]);
    await audit(tx, ctx.institution.id, "campus.created", "campus", c!.id, {});
    return c!;
  });
}

export async function renameCampus(ctx: WorkspaceCtx, id: string, name: string) {
  assertCan(ctx, "institution.manage");
  const r = nameSchema.safeParse(name);
  if (!r.success) throw invalid({ name: "v.required" });
  try {
    await ctxTx(ctx, (tx) => tx.query("update campuses set name=$2 where id=$1", [id, r.data]));
  } catch (e) {
    if (isUniqueViolation(e)) throw invalid({ name: "v.invalid" });
    throw e;
  }
}
