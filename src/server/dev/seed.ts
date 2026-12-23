// SYNTHETIC DEMO DATA (local development and tests only).
// Seeds four fictional institutions through the regular, permission-checked services so the
// demo exercises the same code paths as real use. Privileged SQL (systemQuery) is used only to
// mark accounts verified, flag institutions as demo data and clean up.
//
// Every identity is synthetic: people are called "… Demo", every login uses @demo.tamdan.test and
// every institution has is_demo = true. Passwords come from TAMDAN_DEMO_PASSWORD (local only).
import { randomUUID } from "node:crypto";
import { systemQuery, systemTx } from "../db";
import { ctxTx, loadWorkspaceCtx, type WorkspaceCtx } from "../access/context";
import { getUser, signUp, type UserRow } from "../services/accounts";
import { hashPassword } from "../auth/password";
import { createInstitution, completeSetup, markSetupStep } from "../services/institutions";
import { listCampuses } from "../services/campuses";
import { createPeriod, createProgram, createCourse, createSection, assignTeacher, addMeetingRule } from "../services/academics";
import { createEmployee } from "../services/employees";
import { saveKhqrSettings } from "../services/online-payments";
import { createStudent, enroll, addGuardianLink } from "../services/students";
import { createInvitation, acceptInvitation } from "../services/invitations";
import { addDays, todayInTz } from "@/lib/dates";
import { SETUP_STEPS, type SetupStep } from "@/lib/templates";
import { seedAdmissions } from "./seed-admissions";
import { seedRegistration } from "./seed-registration";
import { seedGradebook } from "./seed-gradebook";
import { seedProgression } from "./seed-progression";
import { seedFees } from "./seed-fees";
import { seedPayments } from "./seed-payments";
import { seedWorkforce } from "./seed-workforce";
import { seedLeave } from "./seed-leave";
import { seedLibrary } from "./seed-library";
import { seedInventory } from "./seed-inventory";
import { seedTransport } from "./seed-transport";
import { seedDormitories } from "./seed-dormitories";
import { seedEvents } from "./seed-events";
import { seedCertificates } from "./seed-certificates";
import { seedHelp } from "./seed-help";
import { seedMessaging } from "./seed-messaging";
import { seedIntegrations } from "./seed-integrations";
import { seedSubscriptions } from "./seed-subscriptions";

export const DEMO_EMAIL_DOMAIN = "demo.tamdan.test";
export const DEMO_SLUGS = ["sunrise-demo", "mekong-demo", "riverside-demo", "lotus-demo"] as const;
/** Not a member of any institution: opens the platform console only. */
const OPERATOR_EMAIL = "platform.operator@demo.tamdan.test";
const TZ = "Asia/Phnom_Penh";

export interface DemoAccount {
  institution: string;
  slug: string;
  /** Active roles, comma separated (e.g. "teacher, guardian"). */
  role: string;
  roles: string[];
  name: string;
  email: string;
  userId: string;
}

export interface SeedSummary {
  created: boolean;
  today: string;
  accounts: DemoAccount[];
}

export function demoPassword(): string {
  return process.env.TAMDAN_DEMO_PASSWORD || "demo-pass-123";
}

const email = (local: string) => `${local}@${DEMO_EMAIL_DOMAIN}`;

// ───────────── Helpers ─────────────

async function ensureUser(name: string, address: string): Promise<UserRow> {
  const addr = address.toLowerCase();
  let [u] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [addr]);
  if (!u) {
    await signUp({ displayName: name, email: addr, password: demoPassword() }, `demo-seed-${randomUUID()}`);
    [u] = await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [addr]);
    if (!u) throw new Error(`Could not create demo account ${addr}. Is TAMDAN_DEMO_PASSWORD at least 10 characters?`);
  } else {
    // A leftover demo account from an earlier run: reset it to the demo password and name.
    await systemQuery("update users set password_hash=$2, display_name=$3, failed_logins=0, locked_until=null where id=$1", [
      u.id,
      await hashPassword(demoPassword()),
      name,
    ]);
  }
  await systemQuery("update users set email_verified_at = coalesce(email_verified_at, now()) where id=$1", [u.id]);
  return (await getUser(u.id))!;
}

async function ctxAs(user: UserRow, slug: string, today: string): Promise<WorkspaceCtx> {
  const ctx = await loadWorkspaceCtx({ ...user }, slug, { today });
  if (!ctx) throw new Error(`demo seed: ${user.email} has no access to ${slug}`);
  return ctx;
}

/** Invite an account to a role (optionally linked to an existing local person) and accept it. */
async function inviteAndAccept(ctx: WorkspaceCtx, user: UserRow, role: string, personId?: string) {
  const { link } = await createInvitation(ctx, { email: user.email, role, personId: personId ?? null });
  const token = link.split("/").pop()!;
  await acceptInvitation(user, token);
}

async function newDemoInstitution(owner: UserRow, slug: string, name: string, type: string) {
  const existing = await systemQuery<{ is_demo: boolean }>("select is_demo from institutions where slug=$1", [slug]);
  if (existing[0] && !existing[0].is_demo) throw new Error(`The address ${slug} is used by a non-demo institution; demo data was not loaded.`);
  const inst = await createInstitution(owner, {
    name,
    type,
    country: "Cambodia",
    language: "en",
    timezone: TZ,
    currency: "USD",
    slug,
    creationKey: `demo-seed-${slug}-${randomUUID()}`,
  });
  await systemQuery("update institutions set is_demo = true where id=$1", [inst.id]);
  return inst;
}

async function finishSetup(ctx: WorkspaceCtx) {
  for (const s of SETUP_STEPS) await markSetupStep(ctx, s as SetupStep);
  await completeSetup(ctx);
  await systemQuery("update institutions set setup = setup || '{\"demoSeeded\": true}'::jsonb where id=$1", [ctx.institution.id]);
}

/** Academic year September–July that contains `today`. */
export function schoolYearFor(today: string) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const start = m >= 8 ? y : y - 1; // August counts as the run-up to the new year
  return { name: `${start}–${start + 1}`, startDate: `${start}-09-01`, endDate: `${start + 1}-07-31` };
}

/** University semester that contains `today`: Aug 1 – Jan 15 or Jan 16 – Jul 31. */
export function semesterFor(today: string) {
  const y = Number(today.slice(0, 4));
  const md = today.slice(5);
  if (md >= "08-01") return { name: `Semester 1 ${y}–${y + 1}`, startDate: `${y}-08-01`, endDate: `${y + 1}-01-15` };
  if (md <= "01-15") return { name: `Semester 1 ${y - 1}–${y}`, startDate: `${y - 1}-08-01`, endDate: `${y}-01-15` };
  return { name: `Semester 2 ${y}`, startDate: `${y}-01-16`, endDate: `${y}-07-31` };
}

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

async function weeklyEveryDay(ctx: WorkspaceCtx, sectionId: string, startTime: string, endTime: string) {
  for (const weekday of ALL_DAYS) await addMeetingRule(ctx, { sectionId, weekday, startTime, endTime });
}

// Synthetic learner names: Latin display name + Khmer local-script name. A few have only a
// single Khmer full name, which the spec allows.
const GRADE7A: { display: string; local?: string; latin?: string }[] = [
  { display: "Chanthy Demo", local: "ចាន់ធី ដេម៉ូ", latin: "Chanthy Demo" },
  { display: "Sokha Chan", local: "ចាន់ សុខា", latin: "Sokha Chan" },
  { display: "Vanna Lim", local: "លឹម វណ្ណា", latin: "Vanna Lim" },
  { display: "Bopha Keo", local: "កែវ បុប្ផា", latin: "Bopha Keo" },
  { display: "Dara Sok", local: "សុខ ដារា", latin: "Dara Sok" },
  { display: "Sreyleak Heng", local: "ហេង ស្រីល័ក្ខ", latin: "Sreyleak Heng" },
  { display: "Visal Chea", local: "ជា វិសាល", latin: "Visal Chea" },
  { display: "Kanika Ouk", local: "អ៊ុក កានិកា", latin: "Kanika Ouk" },
  { display: "Rithy Mao", local: "ម៉ៅ ឫទ្ធី", latin: "Rithy Mao" },
  { display: "Sophal Nhem", local: "ញឹម សុផល", latin: "Sophal Nhem" },
  { display: "Monyrath Prak", local: "ប្រាក់ មុនីរ័ត្ន", latin: "Monyrath Prak" },
  { display: "Pisey Tep", local: "ទេព ពិសី", latin: "Pisey Tep" },
  { display: "Rotana Yim", local: "យឹម រតនា", latin: "Rotana Yim" },
  { display: "Socheata Ly", local: "លី សុជាតា", latin: "Socheata Ly" },
  { display: "Kosal Phan", local: "ផាន់ កុសល", latin: "Kosal Phan" },
  { display: "Malis Seng", local: "សេង ម្លិះ", latin: "Malis Seng" },
  { display: "Narith Kim", local: "គឹម ណារិទ្ធ", latin: "Narith Kim" },
  { display: "ស៊ុន ស្រីនាង" },
  { display: "ហ៊ុល ពៅ" },
  { display: "សំ វិចិត្រ" },
];
const GRADE7B = ["Sothea Demo", "Linda Demo", "Samnang Demo", "Kunthea Demo"];

// ───────────── Seed ─────────────

let running: Promise<SeedSummary> | null = null;

/**
 * Load the demo institutions. Idempotent: when all of them already exist (and were fully seeded)
 * nothing is changed. Demo data loaded before phase 5 is kept and only the new institution is added.
 * A half-finished earlier run is removed and seeded again.
 */
export async function seedDemo(opts: { today?: string } = {}): Promise<SeedSummary> {
  if (process.env.NODE_ENV === "production") throw new Error("Demo data is never loaded in production.");
  if (!running) running = doSeed(opts).finally(() => (running = null));
  return running;
}

async function doSeed(opts: { today?: string }): Promise<SeedSummary> {
  const today = opts.today ?? todayInTz(TZ);
  const state = await systemQuery<{ slug: string; seeded: boolean }>(
    "select slug, coalesce((setup->>'demoSeeded')::boolean, false) as seeded from institutions where slug = any($1::text[]) and is_demo",
    [[...DEMO_SLUGS]],
  );
  if (state.length === DEMO_SLUGS.length && state.every((s) => s.seeded)) {
    return { created: false, today, accounts: await listDemoAccounts() };
  }
  if (state.length === DEMO_SLUGS.length - 1 && state.every((s) => s.seeded && s.slug !== "lotus-demo")) {
    const lotus = await seedLotus(today);
    await seedSubscriptions({ operator: await demoOperator(), lotus, realToday: todayInTz(TZ) });
    return { created: true, today, accounts: await listDemoAccounts() };
  }
  if (state.length) await resetDemo();

  const sunrise = await seedSunrise(today);
  const mekong = await seedMekong(today);
  const riverside = await seedRiverside(today);
  await systemTx((tx) => seedGradebook(tx, { today, institutionIds: [sunrise.institutionId, mekong.institutionId, riverside.institutionId], sunrise }));
  await systemTx((tx) =>
    seedProgression(tx, {
      university: mekong,
      school: { institutionId: sunrise.institutionId, campusId: sunrise.campusId, yearEndDate: schoolYearFor(today).endDate },
    }),
  );
  const lotus = await seedLotus(today);
  const ownerOf = async (slug: string, local: string) => ctxAs((await getUser((await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [email(local)]))[0].id))!, slug, today);
  await seedSubscriptions({
    operator: await demoOperator(),
    sunrise: await ownerOf("sunrise-demo", "sunrise.owner"),
    mekong: await ownerOf("mekong-demo", "mekong.owner"),
    riverside: await ownerOf("riverside-demo", "riverside.owner"),
    lotus,
    realToday: todayInTz(TZ),
  });
  // The seed's verification and invitation mails are noise in the local test inbox.
  await systemQuery("delete from dev_outbox where to_email like $1", [`%@${DEMO_EMAIL_DOMAIN}`]);
  return { created: true, today, accounts: await listDemoAccounts() };
}

async function seedSunrise(today: string) {
  const year = schoolYearFor(today);
  const owner = await ensureUser("Sokha Demo", email("sunrise.owner"));
  await newDemoInstitution(owner, "sunrise-demo", "Sunrise Demo School", "school");
  // Build the year as of its first day so weekly meetings apply from the start of the year.
  const o = await ctxAs(owner, "sunrise-demo", year.startDate);
  const [campus] = await listCampuses(o);
  const period = await createPeriod(o, { name: year.name, kind: "year", startDate: year.startDate, endDate: year.endDate, termCount: 3, subKind: "term" });
  const grade7 = await createProgram(o, { name: "Grade 7", code: "G7", kind: "grade" });
  const g7a = await createSection(o, { name: "Grade 7A", kind: "homeroom", campusId: campus.id, periodId: period.id, programId: grade7!.id, capacity: 40 });
  const g7b = await createSection(o, { name: "Grade 7B", kind: "homeroom", campusId: campus.id, periodId: period.id, programId: grade7!.id, capacity: 40 });

  const staff = async (num: string, name: string, title: string, educator: boolean, mail: string) =>
    (await createEmployee(o, { employeeNumber: num, displayName: name, jobTitle: title, isEducator: educator, campusIds: [campus.id], email: mail, startDate: year.startDate })).personId;
  const directorP = await staff("E-001", "Vichea Demo", "Director", false, email("sunrise.director"));
  const registrarP = await staff("E-002", "Bopha Demo", "Registrar", false, email("sunrise.registrar"));
  const hrP = await staff("E-003", "Rithy Demo", "HR officer", false, email("sunrise.hr"));
  const daraP = await staff("E-004", "Dara Demo", "Teacher", true, email("dara"));
  const mealeaP = await staff("E-005", "Mealea Demo", "Teacher", true, email("sunrise.teacher2"));
  const driverP = await staff("E-006", "Bunthoeun Demo", "Driver", false, email("sunrise.driver"));
  const financeP = await staff("E-007", "Ratha Demo", "Finance officer", false, email("sunrise.finance"));
  // Has no class of their own, so they are free to cover others.
  const channaryP = await staff("E-008", "Channary Demo", "Substitute teacher", true, email("sunrise.substitute"));
  const librarianP = await staff("E-009", "Phalla Demo", "Librarian", false, email("sunrise.librarian"));
  const servicesP = await staff("E-010", "Serey Demo", "Campus services officer", false, email("sunrise.services"));

  await assignTeacher(o, { sectionId: g7a!.id, personId: daraP, startDate: year.startDate });
  await assignTeacher(o, { sectionId: g7b!.id, personId: mealeaP, startDate: year.startDate });
  // Every day of the week so the first class appears in Today on any date.
  await weeklyEveryDay(o, g7a!.id, "07:30", "08:00");
  await weeklyEveryDay(o, g7b!.id, "07:30", "08:00");

  const learners: string[] = [];
  for (const [i, n] of GRADE7A.entries()) {
    const num = `S-${String(i + 1).padStart(3, "0")}`;
    const s = await createStudent(o, {
      studentNumber: num,
      displayName: n.display,
      localName: n.local ?? "",
      latinName: n.latin ?? "",
      campusId: campus.id,
      enrollmentDate: year.startDate,
      birthDate: `2013-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
    });
    await enroll(o, { personId: s.personId, sectionId: g7a!.id, startDate: year.startDate });
    learners.push(s.personId);
  }
  for (const [i, n] of GRADE7B.entries()) {
    const s = await createStudent(o, { studentNumber: `S-${String(21 + i).padStart(3, "0")}`, displayName: n, campusId: campus.id, enrollmentDate: year.startDate });
    await enroll(o, { personId: s.personId, sectionId: g7b!.id, startDate: year.startDate });
  }

  // Accounts. Staff accounts link to their employee records.
  await inviteAndAccept(o, await ensureUser("Vichea Demo", email("sunrise.director")), "director", directorP);
  const bopha = await ensureUser("Bopha Demo", email("sunrise.registrar"));
  await inviteAndAccept(o, bopha, "registrar", registrarP);
  const rithy = await ensureUser("Rithy Demo", email("sunrise.hr"));
  await inviteAndAccept(o, rithy, "hr_officer", hrP);
  await inviteAndAccept(o, await ensureUser("Channary Demo", email("sunrise.substitute")), "teacher", channaryP);
  const ratha = await ensureUser("Ratha Demo", email("sunrise.finance"));
  await inviteAndAccept(o, ratha, "finance_officer", financeP);
  await inviteAndAccept(o, await ensureUser("Bunthoeun Demo", email("sunrise.driver")), "staff", driverP);
  await inviteAndAccept(o, await ensureUser("Phalla Demo", email("sunrise.librarian")), "librarian", librarianP);
  await inviteAndAccept(o, await ensureUser("Serey Demo", email("sunrise.services")), "services_officer", servicesP);
  const dara = await ensureUser("Dara Demo", email("dara"));
  await inviteAndAccept(o, dara, "teacher", daraP);
  const mealea = await ensureUser("Mealea Demo", email("sunrise.teacher2"));
  await inviteAndAccept(o, mealea, "teacher", mealeaP);
  // Learner S-001 has their own account.
  const chanthy = await ensureUser("Chanthy Demo", email("sunrise.student"));
  await inviteAndAccept(o, chanthy, "student", learners[0]);
  // A parent with a verified link to S-001 only.
  const sophea = await ensureUser("Sophea Demo", email("sunrise.guardian"));
  const link = await addGuardianLink(o, { studentPersonId: learners[0], name: "Sophea Demo", email: sophea.email, relationship: "mother", canViewFees: true });
  await inviteAndAccept(o, sophea, "guardian", link.guardianPersonId);
  // Mealea teaches 7B and is also the verified guardian of S-002 (offboarding scenario).
  await addGuardianLink(o, { studentPersonId: learners[1], guardianPersonId: mealeaP, relationship: "aunt" });

  // Phase 2 demo data.
  await systemTx((tx) => seedAdmissions(tx, { institutionId: o.institution.id, campusId: campus.id, programId: grade7!.id, staffUserId: owner.id, today }));

  // Phase 3 demo data: only this institution uses the workforce and finance modules.
  await systemQuery(`update institutions set modules = modules || '{"fees": true}'::jsonb where id=$1`, [o.institution.id]);
  const cashier = await ctxAs(ratha, "sunrise-demo", today);
  await ctxTx(cashier, (tx) => seedFees(tx, { ctx: cashier, learnerPersonIds: learners, periodId: period.id, programId: grade7!.id }));
  await ctxTx(cashier, (tx) => seedPayments(tx, { ctx: cashier, learnerPersonIds: learners }));
  // Demo schools only ever get test codes, whatever account is entered here.
  await saveKhqrSettings(await ctxAs(owner, "sunrise-demo", today), { enabled: true, account: "sunrise_demo@test", name: "Sunrise Demo School", city: "Phnom Penh", merchantId: "", bank: "" });
  await systemTx((tx) => seedWorkforce(tx, { today, institutionId: o.institution.id }));
  await systemTx((tx) =>
    seedLeave(tx, {
      today,
      institutionId: o.institution.id,
      hrUserId: rithy.id,
      awayPersonId: mealeaP,
      awayUserId: mealea.id,
      requesterPersonId: daraP,
      requesterUserId: dara.id,
      substitutePersonId: channaryP,
    }),
  );

  await seedServices({ owner, student: chanthy, guardian: sophea, today, campusId: campus.id, learnerPersonIds: learners, driverPersonId: driverP });
  await finishSetup(await ctxAs(owner, "sunrise-demo", today));
  return {
    institutionId: o.institution.id,
    campusId: campus.id,
    sectionId: g7a!.id,
    teacherUserId: dara.id,
    reviewerUserId: bopha.id,
    learnerPersonIds: learners,
    studentUserId: chanthy.id,
    guardianUserId: sophea.id,
  };
}

/** Phase 4 and 5 demo data: only Sunrise uses the campus services and integrations. */
async function seedServices(d: { owner: UserRow; student: UserRow; guardian: UserRow; today: string; campusId: string; learnerPersonIds: string[]; driverPersonId: string }) {
  const { owner, today, campusId, learnerPersonIds, driverPersonId } = d;
  const slug = "sunrise-demo";
  await systemQuery(`update institutions set modules = modules || '{"library": true, "inventory": true, "transport": true, "dormitories": true, "events": true, "certificates": true, "help": true, "messaging": true, "integrations": true, "offlineAttendance": true}'::jsonb where slug=$1`, [slug]);
  const as = async (local: string) => ctxAs((await getUser((await systemQuery<{ id: string }>("select id from users where lower(email)=$1", [email(local)]))[0].id))!, slug, today);
  const ctx = {
    owner: await ctxAs(owner, slug, today),
    director: await as("sunrise.director"),
    registrar: await as("sunrise.registrar"),
    librarian: await as("sunrise.librarian"),
    services: await as("sunrise.services"),
    student: await ctxAs(d.student, slug, today),
    guardian: await ctxAs(d.guardian, slug, today),
  };
  await seedLibrary({ today, campusId, librarian: ctx.librarian, learnerPersonIds, driverPersonId });
  await seedInventory({ today, campusId, servicesOfficer: ctx.services, driverPersonId });
  await seedTransport({ services: ctx.services, campusId, driverPersonId, learnerPersonIds });
  await seedDormitories({ services: ctx.services, campusId, learnerPersonIds });
  const { pastEventId } = await seedEvents({ today, manager: ctx.services, campusId, learnerIds: learnerPersonIds });
  await seedCertificates({ registrar: ctx.registrar, pastEventId, learnerIds: learnerPersonIds });
  await seedHelp(ctx);
  await seedMessaging(ctx); // last of phase 4: it also sends what the other seeds queued
  await seedIntegrations({ owner: ctx.owner, teacher: await as("dara") });
}

async function seedMekong(today: string) {
  const sem = semesterFor(today);
  const owner = await ensureUser("Kanha Demo", email("mekong.owner"));
  await newDemoInstitution(owner, "mekong-demo", "Mekong Demo University", "university");
  const o = await ctxAs(owner, "mekong-demo", sem.startDate);
  const [campus] = await listCampuses(o);
  const period = await createPeriod(o, { name: sem.name, kind: "semester", startDate: sem.startDate, endDate: sem.endDate });
  const ba = await createProgram(o, { name: "Bachelor of Arts in English", code: "BAE", kind: "program" });
  const eng = await createCourse(o, { name: "English 101", code: "ENG101", credits: 3, programId: ba!.id });
  const math = await createCourse(o, { name: "Mathematics 101", code: "MATH101", credits: 3 });
  const engA = await createSection(o, { name: "ENG101 Section A", kind: "section", campusId: campus.id, periodId: period.id, courseId: eng!.id, programId: ba!.id, capacity: 30 });
  const engB = await createSection(o, { name: "ENG101 Section B", kind: "section", campusId: campus.id, periodId: period.id, courseId: eng!.id, programId: ba!.id, capacity: 30 });
  const mathA = await createSection(o, { name: "MATH101 Section A", kind: "section", campusId: campus.id, periodId: period.id, courseId: math!.id, capacity: 30 });

  const staff = async (num: string, name: string, title: string, educator: boolean, mail: string) =>
    (await createEmployee(o, { employeeNumber: num, displayName: name, jobTitle: title, isEducator: educator, campusIds: [campus.id], email: mail, startDate: sem.startDate })).personId;
  const registrarP = await staff("E-001", "Sovann Demo", "Registrar", false, email("mekong.registrar"));
  const pisethP = await staff("E-002", "Piseth Demo", "Lecturer", true, email("mekong.lecturer1"));
  const leakenaP = await staff("E-003", "Leakena Demo", "Lecturer", true, email("mekong.lecturer2"));

  // Different times so the student taking ENG101-A and MATH101 has no clash.
  await weeklyEveryDay(o, engA!.id, "08:00", "09:30");
  await weeklyEveryDay(o, engB!.id, "10:00", "11:30");
  await weeklyEveryDay(o, mathA!.id, "13:00", "14:30");
  await assignTeacher(o, { sectionId: engA!.id, personId: pisethP, startDate: sem.startDate });
  await assignTeacher(o, { sectionId: mathA!.id, personId: pisethP, startDate: sem.startDate });
  await assignTeacher(o, { sectionId: engB!.id, personId: leakenaP, startDate: sem.startDate });

  const names = ["Rotha Demo", "Sopheap Demo", "Chenda Demo", "Vuthy Demo", "Nimol Demo", "Theary Demo", "Makara Demo", "Kolab Demo", "Sambath Demo", "Davy Demo"];
  const ids: string[] = [];
  for (const [i, n] of names.entries()) {
    const s = await createStudent(o, {
      studentNumber: `S-${String(i + 1).padStart(3, "0")}`, // S-001 also exists at Sunrise
      displayName: n,
      campusId: campus.id,
      enrollmentDate: sem.startDate,
      birthDate: `${2003 + (i % 3)}-0${(i % 9) + 1}-1${i % 9}`,
    });
    ids.push(s.personId);
    await enroll(o, { personId: s.personId, sectionId: i < 5 ? engA!.id : engB!.id, startDate: sem.startDate });
  }
  for (const i of [0, 1, 5, 6]) await enroll(o, { personId: ids[i], sectionId: mathA!.id, startDate: sem.startDate });

  const sovann = await ensureUser("Sovann Demo", email("mekong.registrar"));
  await inviteAndAccept(o, sovann, "registrar", registrarP);
  await inviteAndAccept(o, await ensureUser("Piseth Demo", email("mekong.lecturer1")), "teacher", pisethP);
  await inviteAndAccept(o, await ensureUser("Leakena Demo", email("mekong.lecturer2")), "teacher", leakenaP);
  // S-001 Rotha: adult learner with an account, taking two courses.
  await inviteAndAccept(o, await ensureUser("Rotha Demo", email("mekong.student")), "student", ids[0]);
  // Dara (a teacher at Sunrise) is the guardian of adult learner Rotha here. Adult learners must
  // authorise guardian access explicitly; Rotha has.
  const dara = await ensureUser("Dara Demo", email("dara"));
  const link = await addGuardianLink(o, { studentPersonId: ids[0], name: "Dara Demo", email: dara.email, relationship: "sibling", studentAuthorized: true });
  await inviteAndAccept(o, dara, "guardian", link.guardianPersonId);

  await systemTx((tx) => seedRegistration(tx, { today, mekongInstitutionId: o.institution.id }));
  await finishSetup(await ctxAs(owner, "mekong-demo", today));
  return { institutionId: o.institution.id, campusId: campus.id, studentIds: ids, programId: ba!.id, currentSemesterStart: sem.startDate, registrarUserId: sovann.id };
}

async function seedRiverside(today: string) {
  const start = addDays(today, -28);
  const end = addDays(today, 90);
  const owner = await ensureUser("Nary Demo", email("riverside.owner"));
  await newDemoInstitution(owner, "riverside-demo", "Riverside Demo Training Center", "vocational");
  const o = await ctxAs(owner, "riverside-demo", start);
  const [campus] = await listCampuses(o);
  const intake = await createPeriod(o, { name: `Intake ${start.slice(0, 7)}`, kind: "intake", startDate: start, endDate: end });
  const trade = await createProgram(o, { name: "Electrical installation", code: "ELEC", kind: "trade" });
  const cohort = await createSection(o, {
    name: "Electrical Cohort 1 — practical",
    kind: "cohort",
    campusId: campus.id,
    periodId: intake.id,
    programId: trade!.id,
    capacity: 12,
    startDate: start,
    endDate: end,
  });
  const trainerP = (await createEmployee(o, { employeeNumber: "E-001", displayName: "Kosal Demo", jobTitle: "Trainer", isEducator: true, campusIds: [campus.id], email: email("riverside.trainer"), startDate: start })).personId;
  await assignTeacher(o, { sectionId: cohort!.id, personId: trainerP, startDate: start });
  // Practical workshop session every day of the week.
  await weeklyEveryDay(o, cohort!.id, "14:00", "16:00");
  const trainees = ["Sovanna Demo", "Phearum Demo", "Sreymom Demo", "Heng Demo"];
  for (const [i, n] of trainees.entries()) {
    const s = await createStudent(o, { studentNumber: `T-${String(i + 1).padStart(3, "0")}`, displayName: n, campusId: campus.id, enrollmentDate: start });
    await enroll(o, { personId: s.personId, sectionId: cohort!.id, startDate: start });
  }
  // Joins in the middle of the course: excluded from registers before their start date.
  const late = addDays(today, -3);
  const lj = await createStudent(o, { studentNumber: "T-005", displayName: "Latejoiner Demo", campusId: campus.id, enrollmentDate: late });
  await enroll(o, { personId: lj.personId, sectionId: cohort!.id, startDate: late });

  await inviteAndAccept(o, await ensureUser("Kosal Demo", email("riverside.trainer")), "teacher", trainerP);
  await systemTx((tx) => seedRegistration(tx, { today, riversideInstitutionId: o.institution.id }));
  await finishSetup(await ctxAs(owner, "riverside-demo", today));
  return { institutionId: o.institution.id };
}

/** A small language school whose trial ran out: shows the read-only state. */
async function seedLotus(today: string): Promise<WorkspaceCtx> {
  const start = addDays(today, -40);
  const owner = await ensureUser("Malis Demo", email("lotus.owner"));
  await newDemoInstitution(owner, "lotus-demo", "Lotus Demo Language School", "language");
  const o = await ctxAs(owner, "lotus-demo", start);
  const [campus] = await listCampuses(o);
  const intake = await createPeriod(o, { name: `Intake ${start.slice(0, 7)}`, kind: "intake", startDate: start, endDate: addDays(today, 60) });
  const level = await createProgram(o, { name: "English A1", code: "A1", kind: "level" });
  const group = await createSection(o, { name: "A1 Evening", kind: "group", campusId: campus.id, periodId: intake.id, programId: level!.id, capacity: 15 });
  await weeklyEveryDay(o, group!.id, "17:30", "19:00");
  for (const [i, n] of ["Bora Demo", "Sreyneang Demo", "Visal Demo"].entries()) {
    const s = await createStudent(o, { studentNumber: `L-${String(i + 1).padStart(3, "0")}`, displayName: n, campusId: campus.id, enrollmentDate: start });
    await enroll(o, { personId: s.personId, sectionId: group!.id, startDate: start });
  }
  await finishSetup(o);
  return o;
}

async function demoOperator(): Promise<UserRow> {
  const u = await ensureUser("Platform Demo", OPERATOR_EMAIL);
  await systemQuery("update users set is_platform_operator=true where id=$1", [u.id]);
  return (await getUser(u.id))!;
}

// ───────────── Listing and reset ─────────────

/** The demo platform operator, when demo data is loaded. */
export async function demoOperatorAccount(): Promise<{ userId: string; name: string; email: string } | null> {
  const [r] = await systemQuery<{ id: string; display_name: string; email: string }>("select id, display_name, email from users where lower(email)=$1 and is_platform_operator", [OPERATOR_EMAIL]);
  return r ? { userId: r.id, name: r.display_name, email: r.email } : null;
}

/** Demo accounts with their active roles in demo institutions (for the local role switcher). */
export async function listDemoAccounts(): Promise<DemoAccount[]> {
  const rows = await systemQuery<{ institution: string; slug: string; roles: string[]; name: string; email: string; user_id: string }>(
    `select i.name as institution, i.slug, array_agg(distinct g.role order by g.role) as roles, u.display_name as name, u.email, u.id as user_id
       from users u
       join memberships m on m.user_id = u.id and m.status = 'active'
       join institutions i on i.id = m.institution_id and i.is_demo
       join role_grants g on g.membership_id = m.id and g.revoked_at is null
      where lower(u.email) like $1
      group by i.name, i.slug, u.display_name, u.email, u.id
      order by array_position($2::text[], i.slug), min(array_position($3::text[], g.role)), u.display_name`,
    [`%@${DEMO_EMAIL_DOMAIN}`, [...DEMO_SLUGS], ["owner", "director", "registrar", "hr_officer", "teacher", "staff", "student", "guardian", "finance_officer", "librarian", "services_officer"]],
  );
  return rows.map((r) => ({ institution: r.institution, slug: r.slug, roles: r.roles, role: r.roles.join(", "), name: r.name, email: r.email, userId: r.user_id }));
}

/** True when `userId` is a synthetic demo account with access to a demo institution. */
export async function isDemoAccount(userId: string): Promise<boolean> {
  const r = await systemQuery(
    `select 1 from users u join memberships m on m.user_id=u.id and m.status='active' join institutions i on i.id=m.institution_id and i.is_demo
      where u.id=$1 and lower(u.email) like $2 limit 1`,
    [userId, `%@${DEMO_EMAIL_DOMAIN}`],
  );
  return r.length > 0;
}

/**
 * Remove all demo institutions (their rows cascade) and the demo accounts that are no longer
 * used anywhere else. Real institutions and accounts are never touched.
 */
export async function resetDemo(): Promise<{ institutions: number; users: number }> {
  if (process.env.NODE_ENV === "production") throw new Error("resetDemo is disabled in production.");
  // employee_campuses / employee_hr_records do not cascade from institutions (schema gap), so
  // remove them first; everything else cascades with the institution.
  await systemQuery("delete from employee_campuses where institution_id in (select id from institutions where is_demo)");
  await systemQuery("delete from employee_hr_records where institution_id in (select id from institutions where is_demo)");
  const insts = await systemQuery<{ id: string }>("delete from institutions where is_demo returning id");
  const pattern = `%@${DEMO_EMAIL_DOMAIN}`;
  const users = await systemQuery<{ id: string }>("select id from users where lower(email) like $1", [pattern]);
  let removed = 0;
  for (const u of users) {
    try {
      // Fails (and is skipped) if the account is still referenced by a non-demo institution.
      const r = await systemQuery("delete from users u where u.id=$1 and not exists (select 1 from memberships m where m.user_id=u.id) returning id", [u.id]);
      removed += r.length;
    } catch {
      /* still referenced elsewhere: keep it */
    }
  }
  await systemQuery("delete from dev_outbox where to_email like $1", [pattern]);
  return { institutions: insts.length, users: removed };
}
