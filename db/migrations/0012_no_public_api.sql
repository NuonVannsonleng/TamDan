-- Hosts such as Supabase publish the schema "public" through a web API and grant its tables to the
-- roles anon, authenticated and service_role. TamDan never uses that API: every request goes through the
-- server, which checks who is asking. So those roles get nothing, now and for future tables.
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    continue when not exists (select 1 from pg_roles where rolname = r);
    execute format('revoke all on all tables in schema public from %I', r);
    execute format('revoke all on all sequences in schema public from %I', r);
    execute format('revoke all on all functions in schema public from %I', r);
    execute format('revoke usage on schema public from %I', r);
    execute format('alter default privileges in schema public revoke all on tables from %I', r);
    execute format('alter default privileges in schema public revoke all on sequences from %I', r);
    execute format('alter default privileges in schema public revoke all on functions from %I', r);
  end loop;
end $$;

-- A second lock: row-level security on the tables that hold no institution_id. The server connection owns
-- the tables and is not affected. Without a policy, every other role sees no rows.
alter table auth_sessions enable row level security;
alter table auth_tokens enable row level security;
alter table dev_outbox enable row level security;
alter table rate_limits enable row level security;
alter table schema_migrations enable row level security;
alter table plans enable row level security;
alter table users enable row level security;
alter table platform_settings enable row level security;
-- Workspace code reads these three; which columns is limited by the grants.
create policy workspace_read on users for select to tamdan_app using (true);
create policy workspace_read on plans for select to tamdan_app using (true);
create policy workspace_read on platform_settings for select to tamdan_app using (true);
