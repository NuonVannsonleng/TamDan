// Learners and guardians: schedule, scores, payments and attendance on their first screen, and
// nothing about anyone else.
import { beforeAll, describe, expect, it } from "vitest";
import { freshDb } from "../helpers";
import { demoCtx, personByNumber, TODAY } from "./helpers";
import { seedDemo } from "@/server/dev/seed";
import { systemQuery } from "@/server/db";
import { learnerOverviews, type LearnerOverview } from "@/server/services/portal";
import { portalFees } from "@/server/services/payments";
import { buildNav } from "@/server/nav";

const S = "sunrise-demo";
const as = (who: string, slug = S) => demoCtx(who, slug, TODAY);
const link = (set: string, person: string) => systemQuery(`update guardian_links set ${set} where student_person_id=$1`, [person]);

describe("acceptance · learner and guardian overview", () => {
  let chanthy: string;
  beforeAll(async () => {
    await freshDb();
    await seedDemo({ today: TODAY });
    chanthy = await personByNumber(S, "S-001");
  });

  it("a learner sees their own schedule, scores, payments and attendance", async () => {
    const ctx = await as("sunrise.student");
    const all = await learnerOverviews(ctx);
    expect(all).toHaveLength(1);
    const o = all[0];
    expect(o).toMatchObject({ person_id: chanthy, self: true });
    expect(o.schedule).toMatchObject({ day: TODAY });
    expect((o.schedule as { sessions: { section_name: string }[] }).sessions.map((s) => s.section_name)).toEqual(["Grade 7A"]);
    expect(Array.isArray(o.scores)).toBe(true);
    expect((o.scores as unknown[]).length).toBeLessThanOrEqual(3);
    expect(o.fees).toEqual((await portalFees(ctx, chanthy)).owed);
    expect(o.attendance).toHaveProperty("summary");
  });

  it("a guardian sees the same for the linked learner only, and it follows what staff allow", async () => {
    const seen = async () => (await learnerOverviews(await as("sunrise.guardian"))) as LearnerOverview[];
    const [o, ...rest] = await seen();
    expect(rest).toEqual([]);
    expect(o).toMatchObject({ person_id: chanthy, self: false });
    const own = (await learnerOverviews(await as("sunrise.student")))[0];
    expect({ scores: o.scores, fees: o.fees }).toEqual({ scores: own.scores, fees: own.fees });
    await link("can_view_fees=false, can_view_results=false, can_view_schedule=false, can_view_attendance=false", chanthy);
    expect((await seen())[0]).toMatchObject({ schedule: "hidden", scores: "hidden", fees: "hidden", attendance: "hidden" });
    await link("can_view_fees=true, can_view_results=true, can_view_schedule=true, can_view_attendance=true", chanthy);
    // Asking for a learner who isn't linked gives nothing.
    expect(await learnerOverviews(await as("sunrise.guardian"), await personByNumber(S, "S-003"))).toEqual([]);
  });

  it("an adult learner's guardian sees nothing without the learner's consent", async () => {
    const rotha = await personByNumber("mekong-demo", "S-001");
    expect(await learnerOverviews(await as("dara", "mekong-demo"))).toHaveLength(1);
    await link("student_authorized_at=null", rotha);
    expect(await learnerOverviews(await as("dara", "mekong-demo"))).toEqual([]);
  });

  it("parts the school doesn't use are left out, and staff get no overview", async () => {
    await systemQuery(`update institutions set modules = modules || '{"fees": false}'::jsonb where slug=$1`, [S]);
    expect((await learnerOverviews(await as("sunrise.student")))[0].fees).toBe("off");
    await systemQuery(`update institutions set modules = modules || '{"fees": true}'::jsonb where slug=$1`, [S]);
    for (const who of ["sunrise.director", "dara", "sunrise.finance"]) expect(await learnerOverviews(await as(who))).toEqual([]);
  });

  it("scores and payments are one tap away on a phone", async () => {
    const bar = async (who: string) => buildNav(await as(who)).mobile.map((i) => i.href.replace(`/w/${S}`, "") || "/");
    expect(await bar("sunrise.student")).toEqual(["/", "/timetable", "/my-results", "/fees"]);
    expect(await bar("sunrise.guardian")).toEqual(["/", "/learners", `/learners/${chanthy}/results`, "/fees"]);
    expect(await bar("dara")).toContain("/attendance");
  });
});
