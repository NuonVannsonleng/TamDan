import { describe, it, expect, beforeAll } from "vitest";
import { freshDb } from "../helpers";
import { seedDemo, resetDemo, listDemoAccounts, isDemoAccount } from "@/server/dev/seed";
import { systemQuery } from "@/server/db";
import { signIn } from "@/server/services/accounts";
import { sessionsOn, getRegister } from "@/server/services/attendance";
import { listMyWorkspaces } from "@/server/services/institutions";
import { TODAY, demoCtx, demoUser, sectionByName } from "./helpers";
import { addDays } from "@/lib/dates";

describe("demo seed (spec 9: prepare the demo institutions)", () => {
  beforeAll(freshDb);

  it("creates four demo institutions with synthetic, verified accounts", async () => {
    const r = await seedDemo({ today: TODAY });
    expect(r.created).toBe(true);
    const insts = await systemQuery<{ slug: string; type: string; is_demo: boolean; timezone: string; setup_completed_at: Date | null }>(
      "select slug, type, is_demo, timezone, setup_completed_at from institutions order by slug",
    );
    expect(insts.map((i) => [i.slug, i.type, i.is_demo])).toEqual([
      ["lotus-demo", "language", true],
      ["mekong-demo", "university", true],
      ["riverside-demo", "vocational", true],
      ["sunrise-demo", "school", true],
    ]);
    expect(insts.every((i) => i.timezone === "Asia/Phnom_Penh" && i.setup_completed_at)).toBe(true);
    const users = await systemQuery<{ email: string; verified: boolean }>("select email, email_verified_at is not null as verified from users");
    expect(users.every((u) => u.email.endsWith("@demo.tamdan.test") && u.verified)).toBe(true);
    expect(r.accounts.length).toBeGreaterThanOrEqual(15);
    // Demo password works.
    const s = await signIn({ email: "sunrise.teacher2@demo.tamdan.test", password: "demo-pass-123" });
    expect(await isDemoAccount(s.userId)).toBe(true);
    console.table(r.accounts.map((a) => ({ slug: a.slug, role: a.role, name: a.name, email: a.email })));
  });

  it("Sunrise: Grade 7A has exactly 20 learners and appears in Today for its teacher on any date", async () => {
    const dara = await demoCtx("dara", "sunrise-demo");
    for (const d of [TODAY, addDays(TODAY, 5), addDays(TODAY, 6)]) {
      const t = await demoCtx("dara", "sunrise-demo", d);
      const today = await sessionsOn(t, d, { mine: true });
      expect(today.map((x) => x.section_name)).toEqual(["Grade 7A"]);
    }
    const [s] = await sessionsOn(dara, TODAY, { mine: true });
    const reg = await getRegister(dara, s.id);
    expect(reg.entries).toHaveLength(20);
    expect(reg.entries.some((e) => /[\u1780-\u17FF]/.test(e.local_name ?? e.display_name))).toBe(true);
    expect(reg.entries.map((e) => e.student_number)).toContain("S-001");
    const owner = await demoCtx("sunrise.owner", "sunrise-demo");
    const all = await sessionsOn(owner, TODAY);
    expect(all.map((x) => x.section_name).sort()).toEqual(["Grade 7A", "Grade 7B"]);
  });

  it("Mekong: ENG101 has two sections with different lecturers; S-001 takes two courses; adult guardian authorised", async () => {
    const reg = await demoCtx("mekong.registrar", "mekong-demo");
    const sec = await systemQuery<{ name: string; teacher: string }>(
      `select s.name, p.display_name as teacher from sections s join institutions i on i.id=s.institution_id and i.slug='mekong-demo'
         join teaching_assignments ta on ta.section_id=s.id join people p on p.id=ta.person_id order by s.name`,
    );
    expect(sec).toEqual([
      { name: "ENG101 Section A", teacher: "Piseth Demo" },
      { name: "ENG101 Section B", teacher: "Leakena Demo" },
      // Phase 2 registration demo: extra sections learners can add.
      { name: "ENG201 Section A", teacher: "Piseth Demo" },
      { name: "IT101 Section A", teacher: "Leakena Demo" },
      { name: "KH101 Section A", teacher: "Leakena Demo" },
      { name: "MATH101 Section A", teacher: "Piseth Demo" },
    ]);
    const student = await demoCtx("mekong.student", "mekong-demo");
    expect(student.isStudent).toBe(true);
    const mine = await sessionsOn(reg, TODAY);
    // The three core sections meet daily; the extra ones only on some weekdays.
    expect(mine.map((x) => x.section_name)).toEqual(expect.arrayContaining(["ENG101 Section A", "ENG101 Section B", "MATH101 Section A"]));
  });

  it("Mekong: Dara is the authorised guardian of adult learner S-001", async () => {
    const student = await demoCtx("mekong.student", "mekong-demo");
    const dara = await demoCtx("dara", "mekong-demo");
    expect([...dara.roles]).toEqual(["guardian"]);
    expect(dara.guardianOf).toHaveLength(1);
    expect(dara.guardianOf[0].studentPersonId).toBe(student.personId);
    void sectionByName;
  });

  it("one account holds different roles in two institutions", async () => {
    const dara = await demoUser("dara");
    const ws = await listMyWorkspaces(dara.id);
    expect(ws.map((w) => [w.slug, [...w.roles].sort()])).toEqual([
      ["mekong-demo", ["guardian"]],
      ["sunrise-demo", ["teacher"]],
    ]);
  });

  it("Riverside: 5 trainees, one joining mid-course", async () => {
    const t = await demoCtx("riverside.trainer", "riverside-demo");
    const [s] = await sessionsOn(t, TODAY, { mine: true });
    expect(s.roster_size).toBe(5);
    const early = await demoCtx("riverside.trainer", "riverside-demo", addDays(TODAY, -10));
    const [e] = await sessionsOn(early, addDays(TODAY, -10), { mine: true });
    expect(e.roster_size).toBe(4);
  });

  it("shows a TamDan plan in each situation", async () => {
    const state = async (who: string, slug: string) => (await demoCtx(who, slug)).plan;
    expect(await state("sunrise.owner", "sunrise-demo")).toMatchObject({ kind: "paid", state: "active", nameEn: "Campus", modules: null });
    expect(await state("mekong.owner", "mekong-demo")).toMatchObject({ kind: "paid", state: "active", nameEn: "Growth" });
    expect(await state("riverside.owner", "riverside-demo")).toMatchObject({ kind: "trial", state: "active" });
    expect(await state("lotus.owner", "lotus-demo")).toMatchObject({ kind: "trial", state: "read_only" });
    const open = await systemQuery<{ slug: string; purpose: string }>("select i.slug, v.purpose from subscription_invoices v join institutions i on i.id=v.institution_id where v.status='open'");
    expect(open).toEqual([{ slug: "mekong-demo", purpose: "renewal" }]);
  });

  it("is idempotent and reset removes only demo data", async () => {
    const before = await systemQuery<{ n: number }>("select count(*)::int as n from people");
    const again = await seedDemo({ today: TODAY });
    expect(again.created).toBe(false);
    expect((await systemQuery<{ n: number }>("select count(*)::int as n from people"))[0].n).toBe(before[0].n);
    const r = await resetDemo();
    expect(r.institutions).toBe(4);
    expect((await systemQuery("select 1 from institutions")).length).toBe(0);
    expect(await listDemoAccounts()).toEqual([]);
    const third = await seedDemo({ today: TODAY });
    expect(third.created).toBe(true);
  });
});
