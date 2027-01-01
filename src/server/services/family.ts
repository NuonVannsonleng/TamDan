// Who in a family may hear about a learner: the same rules as the access context.
import { many, type Queryable } from "../db";

/** What a guardian link allows. Column names, so never take one from outside. */
type Right = "can_view_schedule" | "can_view_attendance" | "can_view_fees";

/**
 * Accounts of guardians whose link is confirmed, not ended and allows `right`; for an adult learner only
 * with the learner's consent. With `learners`, also the active learners themselves.
 */
export async function familyUserIds(tx: Queryable, today: string, personIds: string[], right: Right, learners: boolean): Promise<string[]> {
  if (!personIds.length) return [];
  const rows = await many<{ user_id: string }>(
    tx,
    `with usable as (
       select gl.guardian_person_id from guardian_links gl join people p on p.id=gl.student_person_id
        where gl.student_person_id = any($1::uuid[]) and gl.revoked_at is null and gl.verified_at is not null and gl.${right}
          and (gl.expires_at is null or gl.expires_at > now())
          and (p.birth_date is null or p.birth_date > ($2::date - interval '18 years') or gl.student_authorized_at is not null))
     select distinct m.user_id from memberships m join role_grants g on g.membership_id=m.id and g.revoked_at is null
      where m.status='active' and (
        ($3::boolean and g.role='student' and m.person_id = any($1::uuid[]) and exists (select 1 from student_profiles sp where sp.person_id=m.person_id and sp.status='active'))
        or (g.role='guardian' and m.person_id in (select guardian_person_id from usable)))`,
    [personIds, today, learners],
  );
  return rows.map((r) => r.user_id);
}
