// SYNTHETIC DEMO DATA (local development and tests only): admissions for the school demo.
// Turns the Admissions module on, adds one open cycle for next year's Grade 7 with three
// applications from synthetic applicant accounts (submitted, under review, accepted) and one
// closed cycle from last year. Applicant accounts are "… Demo" people at @demo.tamdan.test with
// the demo password (TAMDAN_DEMO_PASSWORD); they have no membership, as real applicants would not.
//
// `tx` must be a privileged transaction (systemTx): it creates applicant user accounts. Every
// workspace row is written with the given institution id explicitly.
import type { Queryable } from "../db";
import { one } from "../db";
import { hashPassword } from "../auth/password";
import { addDays } from "@/lib/dates";
import { DEMO_EMAIL_DOMAIN, demoPassword, schoolYearFor } from "./seed";

export interface SeedAdmissionsIds {
  /** sunrise-demo institution id. */
  institutionId: string;
  /** Its main campus. */
  campusId: string;
  /** The "Grade 7" program. */
  programId: string;
  /** A staff user who records the decisions (the director or owner). */
  staffUserId: string;
  /** The institution's local date (YYYY-MM-DD) the demo is built for. */
  today: string;
}

const APPLICANTS = [
  { name: "Rachana Demo", local: "applicant.rachana", given: "Kolab", family: "Demo", localName: "កុលាប ដេម៉ូ", birth: "2014-05-12", status: "submitted" },
  { name: "Sovann Demo", local: "applicant.sovann", given: "Piseth", family: "Demo", localName: "ពិសិដ្ឋ ដេម៉ូ", birth: "2014-08-03", status: "under_review" },
  { name: "Thida Demo", local: "applicant.thida", given: "Sreypov", family: "Demo", localName: "ស្រីពៅ ដេម៉ូ", birth: "2014-01-27", status: "accepted" },
] as const;

async function ensureApplicant(tx: Queryable, name: string, email: string, hash: string): Promise<string> {
  const r = await one<{ id: string }>(
    tx,
    `insert into users (email, password_hash, display_name, email_verified_at) values ($1,$2,$3, now())
     on conflict ((lower(email))) do update set password_hash = excluded.password_hash, display_name = excluded.display_name,
       email_verified_at = coalesce(users.email_verified_at, now()), failed_logins = 0, locked_until = null
     returning id`,
    [email, hash, name],
  );
  return r!.id;
}

export async function seedAdmissions(tx: Queryable, ids: SeedAdmissionsIds): Promise<{ openCycleId: string; closedCycleId: string; applicantEmails: string[] }> {
  const { institutionId: inst, campusId, programId, staffUserId, today } = ids;
  await tx.query(`update institutions set modules = modules || '{"admissions": true}'::jsonb where id = $1`, [inst]);

  const year = schoolYearFor(today);
  const nextStart = Number(year.startDate.slice(0, 4)) + 1;
  const open = await one<{ id: string }>(
    tx,
    `insert into admission_cycles (institution_id, name, campus_id, program_id, opens_on, closes_on, status, capacity, instructions, created_by)
     values ($1,$2,$3,$4,$5,$6,'open',40,$7,$8) returning id`,
    [
      inst,
      `Grade 7 intake ${nextStart}–${nextStart + 1}`,
      campusId,
      programId,
      addDays(today, -14),
      addDays(today, 60),
      "Synthetic demo cycle. Applicants enter the learner's details and a contact email or phone. The school replies through TamDan.",
      staffUserId,
    ],
  );
  const closed = await one<{ id: string }>(
    tx,
    `insert into admission_cycles (institution_id, name, campus_id, program_id, opens_on, closes_on, status, capacity, instructions, created_by)
     values ($1,$2,$3,$4,$5,$6,'closed',40,null,$7) returning id`,
    [inst, `Grade 7 intake ${year.name}`, campusId, programId, `${nextStart - 1}-03-01`, `${nextStart - 1}-05-31`, staffUserId],
  );

  const hash = await hashPassword(demoPassword());
  const emails: string[] = [];
  for (const [i, a] of APPLICANTS.entries()) {
    const email = `${a.local}@${DEMO_EMAIL_DOMAIN}`;
    emails.push(email);
    const userId = await ensureApplicant(tx, a.name, email, hash);
    const decided = a.status === "accepted";
    const app = await one<{ id: string }>(
      tx,
      `insert into applications (institution_id, cycle_id, applicant_user_id, given_name, family_name, local_name, birth_date, email, phone,
              guardian_name, guardian_phone, previous_school, statement, status, submitted_at, decided_by, decided_at, decision_note, version)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now() - make_interval(days => $15), $16, $17, $18, $19) returning id`,
      [
        inst,
        open!.id,
        userId,
        a.given,
        a.family,
        a.localName,
        a.birth,
        email,
        `012 000 10${i}`,
        a.name,
        `012 000 20${i}`,
        "Synthetic Demo Primary School",
        "Synthetic demo statement.",
        a.status,
        10 - i,
        decided ? staffUserId : null,
        decided ? new Date() : null,
        decided ? "Welcome! Please bring the learner's previous school report on the first day (demo message)." : null,
        a.status === "submitted" ? 2 : a.status === "under_review" ? 3 : 4,
      ],
    );
    const ev = (from: string | null, to: string, by: string, note: string | null = null) =>
      tx.query("insert into application_events (institution_id, application_id, from_status, to_status, note, by_user) values ($1,$2,$3,$4,$5,$6)", [inst, app!.id, from, to, note, by]);
    await ev(null, "draft", userId);
    await ev("draft", "submitted", userId);
    if (a.status !== "submitted") await ev("submitted", "under_review", staffUserId);
    if (a.status === "accepted") await ev("under_review", "accepted", staffUserId, "Welcome! Please bring the learner's previous school report on the first day (demo message).");
  }
  return { openCycleId: open!.id, closedCycleId: closed!.id, applicantEmails: emails };
}
