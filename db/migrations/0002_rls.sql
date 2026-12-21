-- Row-level security: the second, database-enforced tenant boundary.
-- The application runs every workspace query inside a transaction that does
--   SET LOCAL ROLE tamdan_app; set_config('app.institution_id', <id>, true)
-- tamdan_app is not a superuser and has no BYPASSRLS, so it only ever sees rows of that institution.
-- Authentication, invitation lookup and platform tasks run on the privileged connection
-- (server-only code in src/server/db) and never expose rows to the browser directly.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'tamdan_app') then
    create role tamdan_app nologin;
  end if;
end $$;

grant usage on schema public to tamdan_app;
-- The privileged (owner) connection must be able to switch into the restricted role.
do $$ begin execute format('grant tamdan_app to %I', current_user); exception when others then null; end $$;
-- Note: RLS is enabled but not FORCEd, so the table owner (privileged server connection)
-- bypasses it, while tamdan_app is always filtered.

create or replace function app_institution_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.institution_id', true), '')::uuid
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'campuses','people','memberships','role_grants','invitations','audit_events',
    'departments','student_profiles','employee_profiles','employee_campuses','employee_hr_records',
    'guardian_links','academic_periods','programs','courses','rooms','sections',
    'teaching_assignments','program_enrollments','enrollments','meeting_rules','holidays',
    'class_sessions','attendance_registers','attendance_entries','attendance_corrections',
    'announcements','inbox_items','import_jobs'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format(
      'create policy tenant_isolation on %I for all to tamdan_app using (institution_id = app_institution_id()) with check (institution_id = app_institution_id())', t);
    execute format('grant select, insert, update, delete on %I to tamdan_app', t);
  end loop;
end $$;

-- The workspace may read and update its own institution row only.
alter table institutions enable row level security;
create policy tenant_self on institutions for all to tamdan_app
  using (id = app_institution_id()) with check (id = app_institution_id());
grant select, update on institutions to tamdan_app;

-- Workspace code may read limited account columns (names for history, email for invitations).
grant select (id, email, display_name, locale, email_verified_at) on users to tamdan_app;
