// SYNTHETIC DEMO DATA (local development only). Extra content that makes the demo school look lived in:
// news with drawn pictures, hearts, two weeks of attendance, and the blue tick. It only adds, and running it again
// changes nothing. It isn't part of seedDemo(), because the tests count what that creates.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { addDays, todayInTz, isoWeekday } from "@/lib/dates";
import { systemQuery } from "../db";
import { loadWorkspaceCtx, type WorkspaceCtx } from "../access/context";
import { getUser } from "../services/accounts";
import { publishAnnouncement } from "../services/announcements";
import { getRegister, sessionsOn, submitRegister } from "../services/attendance";
import { setHeart } from "../services/feed";
import { requestVerification, verifyInstitution } from "../services/verification";
import { DEMO_EMAIL_DOMAIN } from "./seed";

const SLUG = "sunrise-demo";
const EVERYONE = { roles: [], campusIds: [], sectionIds: [] };

const POSTS = [
  { key: "showcase-library", by: "sunrise.director", daysAgo: 9, hearts: 2, title: "New books in the library", body: "Forty new storybooks arrived this week, in Khmer and in English. Come and choose one at lunch time.", photos: [["library", "Three students reading in front of full bookshelves"]] },
  { key: "showcase-garden", by: "sunrise.director", daysAgo: 6, hearts: 4, title: "Our school garden is growing", body: "Grade 7 planted long beans and morning glory behind the main building. Please walk around the beds, not through them.", photos: [["garden", "Three students beside young plants in the school garden"]] },
  { key: "showcase-days", by: "sunrise.owner", daysAgo: 2, hearts: 6, title: "Science fair and sports day", body: "Thank you to every family who came. Our students showed eleven science projects in the morning and ran six races in the afternoon.\n\nWell done, everyone!", photos: [["fair", "Students looking at science projects on a table"], ["sports", "Three runners on the track in front of a crowd"]] },
] as const;

async function ctxOf(local: string, today: string): Promise<WorkspaceCtx | null> {
  const [u] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [`${local}@${DEMO_EMAIL_DOMAIN}`]);
  return u ? loadWorkspaceCtx((await getUser(u.id))!, SLUG, { today }) : null;
}

async function photo(name: string, alt: string) {
  const data = await readFile(join(/*turbopackIgnore: true*/ process.cwd(), "src/server/dev/photos", `${name}.jpg`)).catch(() => null);
  return data ? [{ data: new Uint8Array(data), alt }] : [];
}

async function seedPosts(today: string) {
  for (const p of POSTS) {
    const [known] = await systemQuery("select 1 as x from announcements a join institutions i on i.id=a.institution_id where i.slug=$1 and a.publish_key=$2", [SLUG, p.key]);
    const ctx = known ? null : await ctxOf(p.by, today);
    if (!ctx) continue;
    const photos = (await Promise.all(p.photos.map(([name, alt]) => photo(name, alt)))).flat();
    const { id } = await publishAnnouncement(ctx, { title: p.title, body: p.body, audience: EVERYONE, publishKey: p.key }, photos);
    await systemQuery("update announcements set published_at = now() - make_interval(days => $2, hours => 3) where id=$1", [id, p.daysAgo]);
    const readers = await systemQuery<{ user_id: string }>("select user_id from inbox_items where announcement_id=$1 order by user_id limit $2", [id, p.hearts]);
    for (const r of readers) {
      const reader = await loadWorkspaceCtx((await getUser(r.user_id))!, SLUG, { today });
      if (reader) await setHeart(reader, id, true);
    }
  }
}

/** Registers for the school days before the last one, which keeps whatever state it has. */
async function seedAttendance(today: string) {
  for (let back = 2; back <= 15; back++) {
    const day = addDays(today, -back);
    if (isoWeekday(day) > 5) continue;
    const owner = await ctxOf("sunrise.owner", day);
    if (!owner) return;
    for (const s of await sessionsOn(owner, day)) {
      if (s.status !== "scheduled" || s.register_status) continue;
      const [t] = await systemQuery<{ user_id: string }>(
        `select m.user_id from teaching_assignments ta join memberships m on m.person_id=ta.person_id and m.institution_id=ta.institution_id
          where ta.section_id=$1 and ta.start_date <= $2 and (ta.end_date is null or ta.end_date >= $2) order by m.user_id limit 1`,
        [s.section_id, day],
      );
      const teacher = t && (await loadWorkspaceCtx((await getUser(t.user_id))!, SLUG, { today: day }));
      if (!teacher) continue;
      const reg = await getRegister(teacher, s.id);
      if (!reg.entries.length) continue;
      const marks = reg.entries.map((r, i) => {
        const n = (i * 7 + back * 5 + Number(s.start_time.slice(0, 2))) % 23;
        return { personId: r.person_id, status: n === 0 || (n === 9 && back % 2) ? "absent" : n === 4 ? "late" : n === 15 && back % 3 === 0 ? "excused" : "present" };
      });
      await submitRegister(teacher, { sessionId: s.id, baseVersion: reg.register?.version ?? 0, submitKey: `showcase-${s.id}`, marks });
    }
  }
}

const SCORES = [
  { title: "Reading and writing 1", kind: "quiz", max: 20, base: 9, daysAgo: 84 },
  { title: "Homework project: my family", kind: "assignment", max: 40, base: 22, daysAgo: 70 },
  { title: "Vocabulary test", kind: "test", max: 30, base: 15, daysAgo: 56 },
  { title: "Reading and writing 2", kind: "quiz", max: 20, base: 13, daysAgo: 42 },
  { title: "Presentation", kind: "assignment", max: 50, base: 34, daysAgo: 28 },
] as const;

/** Older published scores of one class, so a learner's progress has something to draw. */
async function seedScores(today: string) {
  const [section] = await systemQuery<{ id: string; institution_id: string }>("select s.id, s.institution_id from sections s join institutions i on i.id=s.institution_id where i.slug=$1 and s.name='Grade 7A'", [SLUG]);
  if (!section) return;
  const [teacher] = await systemQuery<{ user_id: string }>("select id as user_id from users where lower(email)=$1", [`dara@${DEMO_EMAIL_DOMAIN}`]);
  const [registrar] = await systemQuery<{ user_id: string }>("select id as user_id from users where lower(email)=$1", [`sunrise.registrar@${DEMO_EMAIL_DOMAIN}`]);
  for (const [n, x] of SCORES.entries()) {
    const [known] = await systemQuery("select 1 as x from assessments where section_id=$1 and title=$2", [section.id, x.title]);
    if (known) continue;
    const day = addDays(today, -x.daysAgo);
    const [a] = await systemQuery<{ id: string }>(
      `insert into assessments (institution_id, section_id, title, kind, max_score, weight, assessment_date, results_status, created_by, published_at, published_by)
       values ($1,$2,$3,$4,$5,1,$6,'published',$7,$6::date + interval '3 days',$8) returning id`,
      [section.institution_id, section.id, x.title, x.kind, x.max, day, teacher?.user_id ?? null, registrar?.user_id ?? null],
    );
    const learners = await systemQuery<{ person_id: string }>(
      "select e.person_id from enrollments e join student_profiles sp on sp.person_id=e.person_id where e.section_id=$1 and e.start_date <= $2 and (e.end_date is null or e.end_date >= $2) order by sp.student_number",
      [section.id, day],
    );
    for (const [i, l] of learners.entries())
      await systemQuery("insert into assessment_results (institution_id, assessment_id, person_id, score, mark, entered_by) values ($1,$2,$3,$4,'graded',$5)", [
        section.institution_id,
        a!.id,
        l.person_id,
        Math.min(x.max, x.base + ((i * 7 + n * 3) % Math.ceil(x.max / 3))),
        teacher?.user_id ?? null,
      ]);
  }
}

/** Two demo institutions with the blue tick, and one request waiting for the operator. */
async function seedVerification(today: string) {
  const [document] = await photo("demo-document", "");
  const [op] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1 and is_platform_operator", [`platform.operator@${DEMO_EMAIL_DOMAIN}`]);
  if (!document || !op) return;
  for (const [school, checked] of [["sunrise", true], ["mekong", true], ["riverside", false]] as const) {
    const [u] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [`${school}.owner@${DEMO_EMAIL_DOMAIN}`]);
    const ctx = u && (await loadWorkspaceCtx((await getUser(u.id))!, `${school}-demo`, { today }));
    if (!ctx) continue;
    const [known] = await systemQuery("select 1 as x from institution_verifications where institution_id=$1", [ctx.institution.id]);
    if (known) continue;
    const { id } = await requestVerification(ctx, { registrationNumber: "DEMO-0000", issuer: "Demo Office (invented)", contact: `office@${school}.example.test` }, document.data);
    if (checked) await verifyInstitution(await getUser(op.id), { id, documentChecked: true, contactChecked: true });
  }
  await systemQuery("delete from dev_outbox where to_email like $1 and subject='mail.verified.subject'", [`%@${DEMO_EMAIL_DOMAIN}`]);
}

export async function seedShowcase(opts: { today?: string } = {}): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Demo data is for local development only.");
  const today = opts.today ?? todayInTz("Asia/Phnom_Penh");
  if (!(await ctxOf("sunrise.owner", today))) return;
  await seedPosts(today);
  await seedAttendance(today);
  await seedScores(today);
  await seedVerification(today);
}
