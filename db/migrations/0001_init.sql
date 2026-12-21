-- TamDan phase 1 schema.
-- Tenant boundary: every institution-owned row carries institution_id. Child rows reference
-- parents through composite (institution_id, id) foreign keys so a row can never point at a
-- record from another institution. Row-level security (see 0002_rls.sql) adds a second,
-- database-enforced filter for all queries the application runs as role tamdan_app.

-- ───────────────────────── Global identity (not institution-owned) ─────────────────────────
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  display_name text not null,
  locale text not null default 'en',
  email_verified_at timestamptz,
  is_platform_operator boolean not null default false,
  failed_logins int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index users_email_uq on users (lower(email));

create table auth_sessions (
  id text primary key,                       -- sha256 of the opaque cookie token
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz not null default now(),
  user_agent text,
  revoked_at timestamptz
);
create index auth_sessions_user_idx on auth_sessions (user_id);

create table auth_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('verify_email','reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Local development mail sink ("test inbox"). Nothing is delivered externally in phase 1.
create table dev_outbox (
  id uuid primary key default gen_random_uuid(),
  to_email text not null,
  subject text not null,
  body text not null,
  link text,
  created_at timestamptz not null default now()
);

create table rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count int not null
);

-- ───────────────────────── Institutions ─────────────────────────
create table institutions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  name text not null,
  type text not null check (type in ('school','university','vocational','language','custom')),
  country text not null,
  language text not null default 'en',
  timezone text not null,
  currency text not null default 'USD',
  accent_color text,
  logo_url text,
  status text not null default 'active' check (status in ('active','suspended')),
  labels jsonb not null default '{}'::jsonb,
  modules jsonb not null default '{}'::jsonb,
  working_days int[] not null default '{1,2,3,4,5}',
  setup jsonb not null default '{}'::jsonb,
  setup_completed_at timestamptz,
  is_demo boolean not null default false,
  created_by uuid not null references users(id),
  creation_key text unique,                 -- idempotency key: one wizard submission = one institution
  created_at timestamptz not null default now()
);

create table campuses (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  is_default boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id)
);
create unique index campuses_one_default on campuses (institution_id) where is_default;

-- Institution-local person. One person may be a student, an employee and a guardian at once.
create table people (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  display_name text not null,
  local_name text,                           -- local script, e.g. Khmer
  latin_name text,
  email text,
  phone text,
  birth_date date,
  user_id uuid references users(id),         -- optional linked login account
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (institution_id, id)
);
create unique index people_user_uq on people (institution_id, user_id) where user_id is not null;
create index people_name_idx on people (institution_id, lower(display_name));

create table memberships (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id),
  person_id uuid not null,
  status text not null default 'active' check (status in ('active','suspended','ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (institution_id, id),
  unique (institution_id, user_id),
  foreign key (institution_id, person_id) references people (institution_id, id)
);

-- A role granted to a membership. campus_id null = whole institution.
-- source tells why the grant exists so offboarding can end only employment-related access.
create table role_grants (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  membership_id uuid not null,
  role text not null check (role in ('owner','director','registrar','hr_officer','teacher','staff','student','guardian','finance_officer')),
  campus_id uuid,
  source text not null default 'manual' check (source in ('manual','employment','enrollment','guardian','invitation','creator')),
  granted_by uuid references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references users(id),
  unique (institution_id, id),
  foreign key (institution_id, membership_id) references memberships (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);
create unique index role_grants_active_uq on role_grants (membership_id, role, coalesce(campus_id, '00000000-0000-0000-0000-000000000000'::uuid)) where revoked_at is null;

create table invitations (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner','director','registrar','hr_officer','teacher','staff','student','guardian','finance_officer')),
  campus_id uuid,
  person_id uuid,                           -- existing local person (e.g. employee record) to link
  token_hash text not null unique,
  invited_by uuid not null references users(id),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users(id),
  revoked_at timestamptz,
  revoked_by uuid references users(id),
  replaced_by uuid,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id)
);
create index invitations_inst_idx on invitations (institution_id, created_at desc);

-- Audit trail. institution_id null = platform-level event.
create table audit_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid references institutions(id) on delete cascade,
  actor_user_id uuid references users(id),
  action text not null,
  target_type text,
  target_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_inst_idx on audit_events (institution_id, created_at desc);
create index audit_target_idx on audit_events (institution_id, target_id);

-- ───────────────────────── People profiles ─────────────────────────
create table departments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  unique (institution_id, id),
  unique (institution_id, name)
);

create table student_profiles (
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  student_number text not null,
  campus_id uuid not null,
  status text not null default 'active' check (status in ('active','withdrawn','graduated','archived')),
  enrollment_date date not null default current_date,
  emergency_contact_name text,
  emergency_contact_phone text,
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (institution_id, person_id),
  unique (institution_id, student_number),
  foreign key (institution_id, person_id) references people (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);

create table employee_profiles (
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  employee_number text not null,
  job_title text not null,
  is_educator boolean not null default false,
  department_id uuid,
  employment_type text not null default 'full_time' check (employment_type in ('full_time','part_time','contract','volunteer','other')),
  start_date date not null default current_date,
  end_date date,
  supervisor_person_id uuid,
  status text not null default 'active' check (status in ('active','offboarded')),
  offboarded_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (institution_id, person_id),
  unique (institution_id, employee_number),
  foreign key (institution_id, person_id) references people (institution_id, id),
  foreign key (institution_id, department_id) references departments (institution_id, id),
  foreign key (institution_id, supervisor_person_id) references people (institution_id, id)
);

create table employee_campuses (
  institution_id uuid not null,
  person_id uuid not null,
  campus_id uuid not null,
  primary key (institution_id, person_id, campus_id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);

-- Private HR fields kept apart from the staff directory (HR permission only).
create table employee_hr_records (
  institution_id uuid not null,
  person_id uuid not null,
  contract_reference text,
  contract_end date,
  private_notes text,
  updated_at timestamptz not null default now(),
  primary key (institution_id, person_id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id)
);

-- Verified guardian relationship with an explicit visibility grant.
create table guardian_links (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  guardian_person_id uuid not null,
  student_person_id uuid not null,
  relationship text not null default 'guardian',
  can_view_attendance boolean not null default true,
  can_view_schedule boolean not null default true,
  can_view_announcements boolean not null default true,
  student_authorized_at timestamptz,         -- required for adult learners
  verified_by uuid references users(id),
  verified_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, guardian_person_id) references people (institution_id, id),
  foreign key (institution_id, student_person_id) references people (institution_id, id),
  check (guardian_person_id <> student_person_id)
);
create unique index guardian_links_active_uq on guardian_links (institution_id, guardian_person_id, student_person_id) where revoked_at is null;

-- ───────────────────────── Academics ─────────────────────────
create table academic_periods (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  parent_id uuid,
  name text not null,
  kind text not null check (kind in ('year','term','semester','intake')),
  start_date date not null,
  end_date date not null,
  status text not null default 'active' check (status in ('planned','active','closed')),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, parent_id) references academic_periods (institution_id, id),
  check (end_date >= start_date)
);

create table programs (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  code text,
  kind text not null default 'program' check (kind in ('grade','program','trade','level')),
  archived_at timestamptz,
  unique (institution_id, id)
);

create table courses (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  program_id uuid,
  code text,
  name text not null,
  credits numeric(5,2),
  archived_at timestamptz,
  unique (institution_id, id),
  foreign key (institution_id, program_id) references programs (institution_id, id)
);

create table rooms (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  campus_id uuid not null,
  name text not null,
  capacity int,
  unique (institution_id, id),
  unique (institution_id, campus_id, name),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);

-- A scheduled teaching group: homeroom (daily register), course section, cohort or group.
create table sections (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  campus_id uuid not null,
  period_id uuid,
  program_id uuid,
  course_id uuid,
  name text not null,
  kind text not null check (kind in ('homeroom','section','cohort','group')),
  capacity int check (capacity is null or capacity > 0),
  room_id uuid,
  start_date date,
  end_date date,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  foreign key (institution_id, period_id) references academic_periods (institution_id, id),
  foreign key (institution_id, program_id) references programs (institution_id, id),
  foreign key (institution_id, course_id) references courses (institution_id, id),
  foreign key (institution_id, room_id) references rooms (institution_id, id)
);

create table teaching_assignments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  section_id uuid not null,
  person_id uuid not null,
  role text not null default 'lead' check (role in ('lead','assistant')),
  start_date date not null default current_date,
  end_date date,
  ended_reason text,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, section_id) references sections (institution_id, id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id)
);
create unique index teaching_active_uq on teaching_assignments (institution_id, section_id, person_id) where end_date is null;

create table program_enrollments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  program_id uuid not null,
  start_date date not null,
  end_date date,
  status text not null default 'active' check (status in ('active','completed','withdrawn','transferred')),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, program_id) references programs (institution_id, id)
);

-- Dated membership of a learner in a section. end_date is the last day the learner belongs.
create table enrollments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  section_id uuid not null,
  start_date date not null,
  end_date date,
  status text not null default 'active' check (status in ('active','transferred','withdrawn','completed','graduated')),
  end_reason text,
  transferred_to uuid,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, section_id) references sections (institution_id, id),
  check (end_date is null or end_date >= start_date - 1)
);
-- One open registration per learner per section (no duplicate active registrations).
create unique index enrollments_open_uq on enrollments (institution_id, section_id, person_id) where end_date is null;
create index enrollments_section_idx on enrollments (institution_id, section_id, start_date);

-- Recurring weekly meeting. weekday: 1 = Monday … 7 = Sunday (ISO).
create table meeting_rules (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  section_id uuid not null,
  weekday int not null check (weekday between 1 and 7),
  start_time time not null,
  end_time time not null,
  room_id uuid,
  valid_from date,
  valid_to date,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, section_id) references sections (institution_id, id),
  foreign key (institution_id, room_id) references rooms (institution_id, id),
  check (end_time > start_time)
);

create table holidays (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  campus_id uuid,
  date date not null,
  name text not null,
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);

-- Dated meeting (materialised from rules, or one-off).
create table class_sessions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  section_id uuid not null,
  date date not null,
  start_time time not null,
  end_time time not null,
  room_id uuid,
  meeting_rule_id uuid,
  status text not null default 'scheduled' check (status in ('scheduled','cancelled')),
  cancel_reason text,
  is_one_off boolean not null default false,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, section_id, date, start_time),
  foreign key (institution_id, section_id) references sections (institution_id, id),
  foreign key (institution_id, room_id) references rooms (institution_id, id),
  foreign key (institution_id, meeting_rule_id) references meeting_rules (institution_id, id)
);
create index class_sessions_date_idx on class_sessions (institution_id, date);

-- ───────────────────────── Attendance ─────────────────────────
create table attendance_registers (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  session_id uuid not null,
  status text not null default 'draft' check (status in ('draft','submitted')),
  version int not null default 1,           -- optimistic concurrency token
  submitted_at timestamptz,
  submitted_by uuid references users(id),
  submit_key text,                           -- idempotency key of the accepted submission
  updated_at timestamptz not null default now(),
  updated_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, session_id),       -- exactly one register per session
  foreign key (institution_id, session_id) references class_sessions (institution_id, id)
);

create table attendance_entries (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  register_id uuid not null,
  person_id uuid not null,
  status text check (status in ('present','late','absent','excused')),
  original_status text check (original_status in ('present','late','absent','excused')),
  note text,
  updated_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, register_id, person_id),   -- one entry per register and learner
  foreign key (institution_id, register_id) references attendance_registers (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id)
);

create table attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  entry_id uuid not null,
  old_status text not null,
  new_status text not null,
  reason text not null check (length(trim(reason)) > 0),
  corrected_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, entry_id) references attendance_entries (institution_id, id)
);

-- ───────────────────────── Communication ─────────────────────────
create table announcements (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  title text not null,
  body text not null,
  audience jsonb not null,                   -- { campusIds:[], sectionIds:[], roles:[] }
  recipient_count int not null default 0,
  created_by uuid not null references users(id),
  published_at timestamptz,
  publish_key text,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, publish_key)
);

create table inbox_items (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  announcement_id uuid not null,
  user_id uuid not null references users(id),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, announcement_id, user_id),
  foreign key (institution_id, announcement_id) references announcements (institution_id, id)
);
create index inbox_user_idx on inbox_items (institution_id, user_id, created_at desc);

-- ───────────────────────── Imports ─────────────────────────
create table import_jobs (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  kind text not null check (kind in ('students','employees')),
  status text not null default 'previewed' check (status in ('previewed','committed','discarded')),
  mapping jsonb not null,
  rows jsonb not null,
  results jsonb not null default '{}'::jsonb,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  committed_at timestamptz,
  unique (institution_id, id)
);
