-- Phase 5: platform growth. TamDan's own plans, trials and subscription invoices; integrations.
--
-- This is what an institution pays TamDan. It shares no table, number or balance with what learners
-- pay their institution (fee_plans, invoices, payments in 0005).
--
-- Workspace code (role tamdan_app) may only READ subscription records. They are written by
-- src/server/services/{subscriptions,platform-billing}.ts on the privileged connection.

-- ───────────────────────── Platform settings and plans ─────────────────────────
create table platform_settings (
  id boolean primary key default true check (id),
  trial_days int not null default 30 check (trial_days between 1 and 365),
  grace_days int not null default 14 check (grace_days between 0 and 90),
  renewal_notice_days int not null default 14 check (renewal_notice_days between 1 and 60),
  payment_due_days int not null default 14 check (payment_due_days between 1 and 90),
  seller_name text not null default 'TamDan',
  seller_details text not null default '',        -- address or registration text printed on invoices
  payment_instructions text not null default '',  -- how an institution pays; printed on invoices
  next_invoice_number bigint not null default 1,
  updated_at timestamptz not null default now()
);
insert into platform_settings default values;

create table plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name_en text not null,
  name_km text not null default '',
  summary_en text not null default '',
  summary_km text not null default '',
  student_limit int check (student_limit > 0),     -- null = no limit
  campus_limit int check (campus_limit > 0),
  modules text[],                                  -- null = every module; core modules are always included
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  price_month_minor bigint not null check (price_month_minor >= 0),
  price_year_minor bigint not null check (price_year_minor >= 0),
  sort int not null default 0,
  status text not null default 'draft' check (status in ('draft','offered','retired')),
  version int not null default 1,
  updated_at timestamptz not null default now(),
  check ((price_month_minor = 0) = (price_year_minor = 0))
);

-- Starting values from the pricing model the product owner chose. The operator edits them in the
-- platform console; an institution keeps the terms it started with until its plan is changed.
insert into plans (code, name_en, name_km, student_limit, campus_limit, modules, price_month_minor, price_year_minor, sort, status) values
  ('free', 'Free', 'ឥតគិតថ្លៃ', 50, 1, '{}', 0, 0, 1, 'offered'),
  ('starter', 'Starter', 'ចាប់ផ្តើម', 300, 1, '{gradebook,assignments,progression,registration,competencies,admissions}', 2500, 25000, 2, 'offered'),
  ('growth', 'Growth', 'រីកចម្រើន', 1500, 3, '{gradebook,assignments,progression,registration,competencies,admissions,leave,staffAttendance,contracts,payroll,fees}', 7500, 75000, 3, 'offered'),
  ('campus', 'Campus', 'សាលាធំ', 10000, 10, null, 20000, 200000, 4, 'offered');

-- ───────────────────────── What an institution may use, and when ─────────────────────────
-- One row per dated stretch of use. The terms are copied, so a later change to the plan never
-- changes what was agreed. The newest row covering today is in force.
create table subscription_periods (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  institution_id uuid not null references institutions(id) on delete cascade,
  kind text not null check (kind in ('trial','paid','free','complimentary')),
  plan_id uuid references plans(id),
  plan_name_en text,
  plan_name_km text,
  billing_interval text check (billing_interval in ('month','year')),
  price_minor bigint not null default 0 check (price_minor >= 0),
  currency text not null default 'USD',
  modules text[],                                  -- null = every module
  student_limit int,
  campus_limit int,
  starts_on date not null,
  ends_on date,                                    -- null = open-ended (free, complimentary)
  invoice_id uuid,
  replaced_period_id uuid,                         -- open-ended period this one closed
  revoked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  check (ends_on is null or ends_on >= starts_on),
  check (kind in ('free','complimentary') or ends_on is not null),
  check (kind <> 'paid' or (plan_id is not null and billing_interval is not null and invoice_id is not null))
);
create index subscription_periods_inst_idx on subscription_periods (institution_id, starts_on);

-- What happens at the end of the current paid period. Also the row every change locks first.
create table subscriptions (
  institution_id uuid primary key references institutions(id) on delete cascade,
  renews boolean not null default true,
  next_plan_id uuid references plans(id),
  next_interval text check (next_interval in ('month','year')),
  updated_at timestamptz not null default now(),
  check ((next_plan_id is null) = (next_interval is null))
);

create table subscription_invoices (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  number text not null unique,
  purpose text not null check (purpose in ('start','upgrade','renewal')),
  plan_id uuid not null references plans(id),
  plan_name_en text not null,
  plan_name_km text not null default '',
  billing_interval text not null check (billing_interval in ('month','year')),
  price_minor bigint not null,                     -- full price of one interval
  modules text[],
  student_limit int,
  campus_limit int,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null,
  period_start date,                               -- null: starts when the payment is confirmed
  period_end date,
  prorated_days int,                               -- upgrade: days left of the current period
  prorated_of int,
  issued_on date not null,
  due_on date not null,
  billed_to text not null,
  seller_name text not null,
  seller_details text not null default '',
  payment_instructions text not null default '',
  request_key text,
  issued_by uuid references users(id) on delete set null,  -- null: issued automatically
  created_at timestamptz not null default clock_timestamp(),
  status text not null default 'open' check (status in ('open','paid','void')),
  settled_at timestamptz,
  void_reason text,
  voided_at timestamptz,
  unique (institution_id, id),
  unique (institution_id, request_key),
  check ((status = 'void') = (voided_at is not null))
);
create unique index subscription_invoices_one_open on subscription_invoices (institution_id) where status = 'open';

-- Money recorded against an invoice. Append-only: a mistake is a linked reversal.
create table subscription_entries (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  invoice_id uuid not null,
  kind text not null check (kind in ('payment','credit','reversal')),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null,
  method text check (method in ('bank_transfer','cash','other')),
  reference text,
  received_on date,
  reason text,
  reverses_id uuid unique,
  request_key text not null,
  recorded_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, invoice_id) references subscription_invoices (institution_id, id) on delete cascade,
  foreign key (institution_id, reverses_id) references subscription_entries (institution_id, id) on delete cascade,
  check ((kind = 'payment') = (method is not null and received_on is not null)),
  check ((kind = 'reversal') = (reverses_id is not null)),
  check (kind = 'payment' or reason is not null)
);
create index subscription_entries_invoice_idx on subscription_entries (institution_id, invoice_id);

-- History shown to the owner and the operator, and proof that a reminder went out once.
create table subscription_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  dedupe_key text,
  by_operator boolean not null default false,
  actor_user_id uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, dedupe_key)
);
create index subscription_events_inst_idx on subscription_events (institution_id, created_at desc);

alter table subscription_periods add foreign key (institution_id, invoice_id) references subscription_invoices (institution_id, id) on delete cascade;

-- Issued invoices keep their amounts and terms; entries and events are never rewritten.
create function keep_issued() returns trigger language plpgsql as $$
declare open_cols text[] := tg_argv;
begin
  if (to_jsonb(new) - open_cols) is distinct from (to_jsonb(old) - open_cols) then
    raise exception '% keeps issued records unchanged', tg_table_name;
  end if;
  return new;
end $$;
create trigger keep_issued before update on subscription_invoices for each row execute function keep_issued('status','settled_at','void_reason','voided_at','issued_by');
create trigger keep_issued before update on subscription_entries for each row execute function keep_issued('recorded_by');
create trigger keep_issued before update on subscription_events for each row execute function keep_issued('actor_user_id');
create trigger keep_issued before update on subscription_periods for each row execute function keep_issued('ends_on','revoked_at','created_by');

-- ───────────────────────── Integrations ─────────────────────────
-- Read-only API. Only a hash of the key is stored; it is shown once.
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  scopes text[] not null check (cardinality(scopes) > 0 and scopes <@ array['students','employees','classes','enrollments','attendance']),
  expires_on date not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references users(id),
  unique (institution_id, id)
);
create table api_key_usage (
  institution_id uuid not null references institutions(id) on delete cascade,
  key_id uuid not null,
  day date not null,
  resource text not null,
  requests int not null default 0,
  records int not null default 0,
  primary key (institution_id, key_id, day, resource),
  foreign key (institution_id, key_id) references api_keys (institution_id, id) on delete cascade
);

-- A person's own timetable as a private calendar address.
create table calendar_feeds (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  membership_id uuid not null,
  token_hash text not null unique,
  created_at timestamptz not null default clock_timestamp(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  unique (institution_id, id),
  foreign key (institution_id, membership_id) references memberships (institution_id, id)
);
create unique index calendar_feeds_one_active on calendar_feeds (institution_id, membership_id) where revoked_at is null;

create table webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  url text not null,
  secret text not null,                            -- signs each request; not readable by workspace code
  event_types text[] not null check (cardinality(event_types) > 0),
  status text not null default 'active' check (status in ('active','paused','removed')),
  pause_reason text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id)
);
-- Ids and counts only, never names or marks. The receiver asks the API for details.
create table webhook_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  type text not null,
  data jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id)
);
create table webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  event_id uuid not null,
  endpoint_id uuid not null,
  status text not null default 'queued' check (status in ('queued','sending','delivered','failed','cancelled')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  response_code int,
  reason text,
  simulated boolean not null default true,
  delivered_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, event_id, endpoint_id),
  foreign key (institution_id, event_id) references webhook_events (institution_id, id),
  foreign key (institution_id, endpoint_id) references webhook_endpoints (institution_id, id)
);
create index webhook_deliveries_due_idx on webhook_deliveries (next_attempt_at) where status = 'queued';
create index webhook_deliveries_endpoint_idx on webhook_deliveries (institution_id, endpoint_id, created_at desc);
create index webhook_deliveries_lease_idx on webhook_deliveries (lease_until) where status = 'sending';

-- ───────────────────────── Which terms are in force ─────────────────────────
-- active: a period covers today. grace: it ended at most grace_days ago; everything still works.
-- read_only: nobody can add or change records; reading and exporting go on.
create function plan_status(p_institution uuid)
returns table (period_id uuid, kind text, state text, plan_id uuid, plan_name_en text, plan_name_km text, modules text[],
               student_limit int, campus_limit int, starts_on date, ends_on date, read_only_from date, today date)
language sql stable as $$
  select p.id, p.kind,
         case when p.id is null then 'read_only'
              when p.ends_on is null or p.ends_on >= i.d then 'active'
              when p.ends_on + s.grace_days >= i.d then 'grace'
              else 'read_only' end,
         p.plan_id, p.plan_name_en, p.plan_name_km, p.modules, p.student_limit, p.campus_limit, p.starts_on, p.ends_on,
         p.ends_on + s.grace_days + 1, i.d
    from (select id, (now() at time zone timezone)::date as d from institutions where id = p_institution) i
    cross join platform_settings s
    left join lateral (
      select * from subscription_periods sp
       where sp.institution_id = i.id and sp.revoked_at is null and sp.starts_on <= i.d
       order by (sp.ends_on is null or sp.ends_on >= i.d) desc,
                case when sp.ends_on is null or sp.ends_on >= i.d then null else sp.ends_on end desc nulls first,
                sp.seq desc
       limit 1) p on true
$$;

-- ───────────────────────── Enforcement ─────────────────────────
-- tenantTx() sets these for every workspace transaction (empty = no restriction):
--   app.plan_read_only  '1' when read-only
--   app.plan_modules    '=a,b,c' when only these optional modules may be changed
--   app.student_limit, app.campus_limit
-- Privileged code (platform console, message worker, seeds) sets none of them.
create function plan_guard() returns trigger language plpgsql as $$
declare allowed text := coalesce(current_setting('app.plan_modules', true), '');
begin
  if current_setting('app.plan_read_only', true) = '1' then
    raise exception 'workspace is read-only' using errcode = 'TD001';
  end if;
  if tg_argv[0] <> 'core' and left(allowed, 1) = '=' and not (tg_argv[0] = any (string_to_array(substr(allowed, 2), ','))) then
    raise exception 'module % is not in the plan', tg_argv[0] using errcode = 'TD002';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create function plan_student_limit() returns trigger language plpgsql as $$
declare lim int := nullif(current_setting('app.student_limit', true), '')::int;
begin
  if lim is null or new.status <> 'active' then return null; end if;
  if tg_op = 'UPDATE' and old.status = 'active' then return null; end if;
  -- One at a time per institution, so two people adding the last learner can't both succeed.
  perform pg_advisory_xact_lock(hashtextextended('students:' || new.institution_id::text, 0));
  if (select count(*) from student_profiles where institution_id = new.institution_id and status = 'active') > lim then
    raise exception 'student limit reached' using errcode = 'TD003';
  end if;
  return null;
end $$;
create trigger plan_student_limit after insert or update of status on student_profiles for each row execute function plan_student_limit();

create function plan_campus_limit() returns trigger language plpgsql as $$
declare lim int := nullif(current_setting('app.campus_limit', true), '')::int;
begin
  if lim is null or new.archived_at is not null then return null; end if;
  if tg_op = 'UPDATE' and old.archived_at is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('campuses:' || new.institution_id::text, 0));
  if (select count(*) from campuses where institution_id = new.institution_id and archived_at is null) > lim then
    raise exception 'campus limit reached' using errcode = 'TD004';
  end if;
  return null;
end $$;
create trigger plan_campus_limit after insert or update of archived_at on campuses for each row execute function plan_campus_limit();

do $$
declare m record; t text;
begin
  for m in select * from (values
    ('core', array['campuses','people','departments','student_profiles','employee_profiles','employee_campuses','employee_hr_records',
                   'academic_periods','programs','courses','rooms','sections','teaching_assignments','program_enrollments','enrollments',
                   'meeting_rules','holidays','attendance_registers','attendance_entries','attendance_corrections','announcements',
                   'import_jobs','document_counters']),
    ('gradebook', array['grading_schemes','grade_bands','assessments','assessment_results','result_amendments']),
    ('assignments', array['submissions','submission_files']),
    ('progression', array['course_results','report_cards','promotion_runs','promotion_decisions']),
    ('registration', array['course_prerequisites','registration_windows','registration_events']),
    ('competencies', array['competencies','competency_assessments']),
    ('admissions', array['admission_cycles','applications','application_events']),
    ('leave', array['workforce_settings','leave_types','leave_allowances','leave_requests','leave_request_days','leave_request_events','cover_assignments']),
    ('staffAttendance', array['staff_attendance','staff_attendance_changes']),
    ('contracts', array['employment_contracts']),
    ('payroll', array['pay_components','employee_pay_components','payroll_runs','payroll_lines']),
    ('fees', array['finance_settings','fee_plans','fee_plan_items','fee_plan_installments','scholarships','scholarship_awards','invoices',
                   'invoice_lines','invoice_installments','invoice_adjustments','payments','payment_allocations','payment_reversals',
                   'reconciliations','reconciliation_items']),
    ('library', array['library_settings','library_titles','library_copies','library_loans','library_loan_events','library_holds']),
    ('inventory', array['inventory_locations','inventory_items','inventory_movements','inventory_assets','inventory_asset_assignments']),
    ('transport', array['transport_vehicles','transport_routes','transport_stops','transport_riders','transport_trips','transport_trip_riders']),
    ('dormitories', array['dormitories','dormitory_rooms','dormitory_stays']),
    ('events', array['events','event_registrations']),
    ('certificates', array['certificate_templates','certificates']),
    ('help', array['help_topics','help_topic_agents','help_requests','help_messages','help_request_events']),
    ('messaging', array['message_batches','message_deliveries'])
  ) as x(module, tables) loop
    foreach t in array m.tables loop
      execute format('create trigger plan_guard before insert or update or delete on %I for each row execute function plan_guard(%L)', t, m.module);
    end loop;
  end loop;

  -- Ending someone's access must always work, so only new grants, invitations and links are refused.
  foreach t in array array['memberships','role_grants','invitations','guardian_links'] loop
    execute format('create trigger plan_guard before insert or delete on %I for each row execute function plan_guard(%L)', t, 'core');
  end loop;
  foreach t in array array['api_keys','calendar_feeds','webhook_endpoints'] loop
    execute format('create trigger plan_guard before insert on %I for each row execute function plan_guard(%L)', t, 'integrations');
  end loop;
end $$;
-- Dated class sessions are written out when a timetable is opened, so inserts stay allowed.
create trigger plan_guard before update or delete on class_sessions for each row execute function plan_guard('core');
create trigger plan_guard before update on institutions for each row execute function plan_guard('core');
-- Deliberately not guarded: audit_events (exports are logged), inbox_items (marking as read),
-- contact_* (opting out must always work), message_attempts, webhook_events, webhook_deliveries.

-- ───────────────────────── Existing institutions ─────────────────────────
update institutions set modules = modules || '{"integrations": false, "offlineAttendance": false}'::jsonb;
insert into subscriptions (institution_id) select id from institutions;
insert into subscription_periods (institution_id, kind, starts_on, ends_on)
select i.id, case when i.is_demo then 'complimentary' else 'trial' end, (now() at time zone i.timezone)::date,
       case when i.is_demo then null else (now() at time zone i.timezone)::date + s.trial_days - 1 end
  from institutions i cross join platform_settings s;

-- ───────────────────────── Row-level security and privileges ─────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'subscription_periods','subscriptions','subscription_invoices','subscription_entries','subscription_events',
    'api_keys','api_key_usage','calendar_feeds','webhook_endpoints','webhook_events','webhook_deliveries'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy tenant_isolation on %I for all to tamdan_app using (institution_id = app_institution_id()) with check (institution_id = app_institution_id())', t);
    execute format('revoke all on %I from tamdan_app', t);
  end loop;
  foreach t in array array[
    'plans','subscription_periods','subscriptions','subscription_invoices','subscription_entries','subscription_events','api_key_usage'
  ] loop
    execute format('grant select on %I to tamdan_app', t);
  end loop;
end $$;
grant select (id, trial_days, grace_days, renewal_notice_days, payment_due_days, seller_name, seller_details, payment_instructions) on platform_settings to tamdan_app;

grant select (id, institution_id, name, key_prefix, scopes, expires_on, created_by, created_at, last_used_at, revoked_at, revoked_by) on api_keys to tamdan_app;
grant insert on api_keys to tamdan_app;
grant update (revoked_at, revoked_by) on api_keys to tamdan_app;
grant select (id, institution_id, membership_id, created_at, last_used_at, revoked_at) on calendar_feeds to tamdan_app;
grant insert on calendar_feeds to tamdan_app;
grant update (revoked_at) on calendar_feeds to tamdan_app;
grant select (id, institution_id, name, url, event_types, status, pause_reason, created_by, created_at) on webhook_endpoints to tamdan_app;
grant insert on webhook_endpoints to tamdan_app;
grant update (name, event_types, status, pause_reason) on webhook_endpoints to tamdan_app;
grant select, insert on webhook_events to tamdan_app;
grant select, insert on webhook_deliveries to tamdan_app;
grant update (status, reason, next_attempt_at, updated_at) on webhook_deliveries to tamdan_app;
