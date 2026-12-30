import { systemQuery } from "./db";

/**
 * TAMDAN_DEMO_SITE=1: a public address that holds synthetic data only. New accounts are closed, because
 * their verification email would never arrive and strangers shouldn't leave personal data here.
 * Signing in still needs the demo password; nothing is unlocked by this setting.
 */
export const isDemoSite = () => process.env.TAMDAN_DEMO_SITE === "1";

/** The demo people to choose from on the sign-in form, or nothing on any other site. */
export async function demoPeople(): Promise<{ email: string; name: string; roles: string[]; institution: string }[] | undefined> {
  if (!isDemoSite()) return undefined;
  return systemQuery(
    `select u.email, u.display_name as name, i.name as institution, array_agg(distinct g.role order by g.role) as roles
       from users u
       join memberships m on m.user_id = u.id and m.status = 'active'
       join institutions i on i.id = m.institution_id and i.is_demo and i.status = 'active'
       join role_grants g on g.membership_id = m.id and g.revoked_at is null
      where u.email like '%@demo.tamdan.test'
      group by u.email, u.display_name, i.name, i.created_at
      order by i.created_at, bool_or(g.role = 'owner') desc, bool_or(g.role = 'director') desc, u.display_name`,
  );
}
