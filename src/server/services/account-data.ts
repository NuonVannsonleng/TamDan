// A person's own account: a copy of what TamDan keeps about it, and deleting it.
// Records that a school made belong to the school: the person asks there (personal-data.ts).
import { randomBytes } from "node:crypto";
import { many, one, systemTx, type Queryable } from "../db";
import { conflict } from "../errors";
import { isDemoSite } from "../demo-site";
import type { Section } from "../personal-data-file";
import { audit } from "./audit";
import { confirmCode, confirmPassword } from "./two-step";

export async function copyOfAccount(userId: string): Promise<{ name: string; sections: Section[] }> {
  return systemTx(async (tx) => {
    const rows = (sql: string) => many<Record<string, unknown>>(tx, sql, [userId]);
    const [account] = await rows("select display_name, email, locale as language, email_verified_at, created_at from users where id=$1");
    const sections: Section[] = [
      { title: "account", rows: [account] },
      { title: "two_step_sign_in", rows: await rows("select confirmed_at as turned_on_at from user_two_step where user_id=$1 and confirmed_at is not null") },
      { title: "devices", rows: await rows("select user_agent as browser, created_at as signed_in_at, last_seen_at, revoked_at as signed_out_at from auth_sessions where user_id=$1 order by created_at") },
      {
        title: "workspaces",
        rows: await rows(
          `select i.name as institution, m.status, m.created_at as joined_at, m.ended_at, (select string_agg(distinct g.role, ', ') from role_grants g where g.membership_id=m.id) as roles
             from memberships m join institutions i on i.id=m.institution_id where m.user_id=$1 order by m.created_at`,
        ),
      },
      {
        title: "applications",
        rows: await rows(
          `select i.name as institution, c.name as admission, a.status, a.given_name, a.family_name, a.local_name, a.birth_date, a.email, a.phone, a.guardian_name, a.guardian_phone, a.previous_school, a.statement, a.submitted_at, a.created_at
             from applications a join institutions i on i.id=a.institution_id join admission_cycles c on c.id=a.cycle_id where a.applicant_user_id=$1 order by a.created_at`,
        ),
      },
      {
        title: "message_settings",
        rows: await rows("select i.name as institution, p.email_enabled, p.message_enabled, p.message_address, p.telegram_chat_id, p.telegram_linked_at, p.updated_at from contact_preferences p join institutions i on i.id=p.institution_id where p.user_id=$1"),
      },
      { title: "feedback", rows: await rows("select i.name as institution, f.kind, f.message, f.page, f.device, f.created_at, f.reply, f.decided_at as answered_at from feedback f join institutions i on i.id=f.institution_id where f.user_id=$1 order by f.created_at") },
      { title: "activity", rows: await rows("select a.created_at, i.name as institution, a.action from audit_events a left join institutions i on i.id=a.institution_id where a.actor_user_id=$1 order by a.created_at limit 20000") },
    ];
    await audit(tx, null, "account.data_downloaded", "user", userId, {}, userId);
    return { name: String(account.display_name), sections: sections.filter((s) => s.rows.length) };
  });
}

/** What stands in the way of deleting this account: message keys, with the institution where it matters. */
export async function deleteBlockers(userId: string, tx?: Queryable): Promise<{ key: string; institution?: string }[]> {
  if (!tx) return systemTx((t) => deleteBlockers(userId, t));
  if (isDemoSite()) return [{ key: "privacy.account.demo" }];
  const u = await one<{ is_platform_operator: boolean }>(tx, "select is_platform_operator from users where id=$1", [userId]);
  if (u?.is_platform_operator) return [{ key: "privacy.account.operator" }];
  const alone = await many<{ name: string }>(
    tx,
    `select i.name from memberships m join role_grants g on g.membership_id=m.id and g.role='owner' and g.revoked_at is null join institutions i on i.id=m.institution_id
      where m.user_id=$1 and m.status='active'
        and not exists (select 1 from memberships o join role_grants h on h.membership_id=o.id and h.role='owner' and h.revoked_at is null
                         where o.institution_id=m.institution_id and o.user_id<>$1 and o.status='active')
      order by 1`,
    [userId],
  );
  return alone.map((i) => ({ key: "privacy.account.lastOwner", institution: i.name }));
}

/**
 * Can't be undone. The row stays without a name, because work the person did points to it. Their access
 * ends everywhere; a school keeps its own records, no longer connected to an account.
 */
export async function deleteAccount(userId: string, input: { password: string; code: string }): Promise<void> {
  await confirmPassword(userId, input.password);
  await systemTx(async (tx) => {
    const u = await one<{ email: string }>(tx, "select email from users where id=$1 for update", [userId]);
    if (!u) throw conflict("error.unexpected");
    // Two owners who leave at the same moment take turns: the second one is then the last owner.
    await tx.query("select i.id from institutions i where i.id in (select institution_id from memberships where user_id=$1 and status='active') order by i.id for update", [userId]);
    const [blocker] = await deleteBlockers(userId, tx);
    if (blocker) throw conflict(blocker.key, { institution: blocker.institution });
    await confirmCode(tx, userId, input.code);
    const mine = "(select id from memberships where user_id=$1)";
    for (const sql of [
      `delete from calendar_feeds where membership_id in ${mine}`,
      `update role_grants set revoked_at=now(), revoked_by=$1 where revoked_at is null and membership_id in ${mine}`,
      "update memberships set status='ended', ended_at=now() where user_id=$1 and status='active'",
      "update people set user_id=null where user_id=$1 and erased_at is null",
      "delete from auth_sessions where user_id=$1",
      "delete from auth_tokens where user_id=$1",
      "delete from user_recovery_codes where user_id=$1",
      "delete from user_two_step where user_id=$1",
      "delete from contact_verifications where user_id=$1",
      "delete from telegram_links where user_id=$1",
      "delete from contact_consent_events where user_id=$1",
      "delete from contact_preferences where user_id=$1",
      "delete from announcement_hearts where user_id=$1",
      "delete from inbox_items where user_id=$1",
      "delete from feedback where user_id=$1",
      "delete from message_attempts where delivery_id in (select id from message_deliveries where user_id=$1)",
      "delete from message_deliveries where user_id=$1",
      // An application that was never sent belongs to the person alone.
      "delete from application_events where application_id in (select id from applications where applicant_user_id=$1 and submitted_at is null)",
      "delete from applications where applicant_user_id=$1 and submitted_at is null",
    ])
      await tx.query(sql, [userId]);
    for (const box of ["dev_outbox", "mail_queue"]) await tx.query(`delete from ${box} where lower(to_email)=lower($1)`, [u.email]);
    await tx.query("update invitations set email=$2 where accepted_by=$1", [userId, `deleted-${userId}@deleted.invalid`]);
    await tx.query("update users set email=$2, display_name='Deleted account', password_hash=$3, email_verified_at=null, locked_until=null where id=$1", [
      userId,
      `deleted-${userId}@deleted.invalid`,
      `deleted:${randomBytes(16).toString("hex")}`, // not a hash, so no password can match
    ]);
    await audit(tx, null, "account.deleted", "user", userId, {}, userId);
  });
}
