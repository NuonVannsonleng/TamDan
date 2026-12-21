-- Phase 2: learning and academic progress (spec section 8).
-- Every table carries institution_id with composite foreign keys, like phase 1, and is covered by
-- the tenant_isolation RLS policy at the end of this file. Issued academic records are never
-- deleted: changes are amendments, withdrawals or new rows that point at the old ones.

-- ───────────────────────── Grading schemes ─────────────────────────
-- Configured by each institution. TamDan never assumes a country's grading scale.
create table grading_schemes (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  pass_percent numeric(6,2) not null default 50 check (pass_percent between 0 and 100),
  is_default boolean not null default false,
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id)
);
create unique index grading_schemes_one_default on grading_schemes (institution_id) where is_default and archived_at is null;

-- A band maps a percentage range (min_percent and above, up to the next band) to a label
-- and optional grade points used for GPA.
create table grade_bands (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  scheme_id uuid not null,
  label text not null,
  min_percent numeric(6,2) not null check (min_percent between 0 and 100),
  grade_points numeric(4,2) check (grade_points is null or grade_points >= 0),
  is_passing boolean not null default true,
  unique (institution_id, id),
  unique (institution_id, scheme_id, label),
  unique (institution_id, scheme_id, min_percent),
  foreign key (institution_id, scheme_id) references grading_schemes (institution_id, id) on delete cascade
);

alter table sections add column grading_scheme_id uuid;
alter table sections add foreign key (institution_id, grading_scheme_id) references grading_schemes (institution_id, id);

-- ───────────────────────── Assessments and results ─────────────────────────
-- results_status workflow: draft → in_review → (returned → in_review)* → approved → published.
-- Learners and guardians only ever see results of published assessments.
create table assessments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  section_id uuid not null,
  period_id uuid,
  title text not null,
  kind text not null default 'test' check (kind in ('exam','test','quiz','assignment','project','practical','other')),
  max_score numeric(7,2) not null check (max_score > 0),
  weight numeric(6,2) not null default 1 check (weight >= 0),
  assessment_date date,
  due_at timestamptz,
  instructions text,
  accepts_submissions boolean not null default false,
  allow_late boolean not null default true,
  results_status text not null default 'draft' check (results_status in ('draft','in_review','returned','approved','published')),
  submitted_by uuid references users(id),
  submitted_at timestamptz,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  review_comment text,
  published_by uuid references users(id),
  published_at timestamptz,
  version int not null default 1,
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, section_id) references sections (institution_id, id),
  foreign key (institution_id, period_id) references academic_periods (institution_id, id)
);
create index assessments_section_idx on assessments (institution_id, section_id);

create table assessment_results (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  assessment_id uuid not null,
  person_id uuid not null,
  score numeric(7,2) check (score is null or score >= 0),
  mark text not null default 'graded' check (mark in ('graded','absent','excused','missing')),
  comment text,
  entered_by uuid references users(id),
  entered_at timestamptz not null default now(),
  version int not null default 1,
  unique (institution_id, id),
  unique (institution_id, assessment_id, person_id),
  foreign key (institution_id, assessment_id) references assessments (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id)
);

-- A change to a result after publication keeps the original values.
create table result_amendments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  result_id uuid not null,
  old_score numeric(7,2),
  old_mark text not null,
  new_score numeric(7,2),
  new_mark text not null,
  reason text not null check (length(trim(reason)) > 0),
  amended_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, result_id) references assessment_results (institution_id, id)
);

-- ───────────────────────── Submissions ─────────────────────────
-- Each attempt is kept; the highest attempt is the current one.
create table submissions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  assessment_id uuid not null,
  person_id uuid not null,
  attempt int not null default 1 check (attempt > 0),
  body text,
  submitted_by uuid not null references users(id),
  submitted_at timestamptz not null default now(),
  is_late boolean not null default false,
  submit_key text,
  unique (institution_id, id),
  unique (institution_id, assessment_id, person_id, attempt),
  unique (institution_id, submit_key),
  foreign key (institution_id, assessment_id) references assessments (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id)
);

create table submission_files (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  submission_id uuid not null,
  filename text not null,
  content_type text not null,
  size_bytes int not null check (size_bytes > 0 and size_bytes <= 5000000),
  data bytea not null,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, submission_id) references submissions (institution_id, id)
);

-- ───────────────────────── Final course results, report cards, transcripts ─────────────────────────
-- One final result per learner per section, computed from published assessments when the
-- section is finalized. Transcripts, GPA and prerequisite checks read only these rows.
create table course_results (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  section_id uuid,
  course_id uuid,
  period_id uuid,
  title text not null,                       -- course/section name at the time, kept for history
  percent numeric(6,2),
  band_label text,
  grade_points numeric(4,2),
  credits_attempted numeric(5,2),
  credits_earned numeric(5,2),
  passed boolean,
  source text not null default 'computed' check (source in ('computed','manual','transfer')),
  status text not null default 'final' check (status in ('final','superseded','withdrawn')),
  supersedes_id uuid,
  note text,
  finalized_by uuid references users(id),
  finalized_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, section_id) references sections (institution_id, id),
  foreign key (institution_id, course_id) references courses (institution_id, id),
  foreign key (institution_id, period_id) references academic_periods (institution_id, id),
  foreign key (institution_id, supersedes_id) references course_results (institution_id, id)
);
create unique index course_results_current_uq on course_results (institution_id, person_id, section_id) where status = 'final' and section_id is not null;

-- A report card is a snapshot: later changes to results never rewrite an issued card.
create table report_cards (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  period_id uuid not null,
  status text not null default 'draft' check (status in ('draft','published','withdrawn')),
  snapshot jsonb not null,
  gpa numeric(4,2),
  credits_earned numeric(6,2),
  comment text,
  generated_by uuid references users(id),
  generated_at timestamptz not null default now(),
  published_by uuid references users(id),
  published_at timestamptz,
  withdrawn_reason text,
  version int not null default 1,
  unique (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, period_id) references academic_periods (institution_id, id)
);
create unique index report_cards_current_uq on report_cards (institution_id, person_id, period_id) where status <> 'withdrawn';

-- ───────────────────────── Promotion ─────────────────────────
-- A registrar advances a cohort. Old enrollments are closed (never deleted) and new ones opened.
create table promotion_runs (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  from_section_id uuid not null,
  to_period_id uuid,
  effective_date date not null,
  status text not null default 'draft' check (status in ('draft','applied','cancelled')),
  note text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  applied_by uuid references users(id),
  applied_at timestamptz,
  unique (institution_id, id),
  foreign key (institution_id, from_section_id) references sections (institution_id, id),
  foreign key (institution_id, to_period_id) references academic_periods (institution_id, id)
);

create table promotion_decisions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  run_id uuid not null,
  person_id uuid not null,
  decision text not null check (decision in ('promote','repeat','graduate','withdraw','hold')),
  target_section_id uuid,
  target_program_id uuid,
  note text,
  from_enrollment_id uuid,
  to_enrollment_id uuid,
  unique (institution_id, id),
  unique (institution_id, run_id, person_id),
  foreign key (institution_id, run_id) references promotion_runs (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, target_section_id) references sections (institution_id, id),
  foreign key (institution_id, target_program_id) references programs (institution_id, id),
  foreign key (institution_id, from_enrollment_id) references enrollments (institution_id, id),
  foreign key (institution_id, to_enrollment_id) references enrollments (institution_id, id)
);

-- ───────────────────────── Registration: prerequisites, add/drop ─────────────────────────
create table course_prerequisites (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  course_id uuid not null,
  requires_course_id uuid not null,
  min_percent numeric(6,2) check (min_percent is null or min_percent between 0 and 100),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, course_id, requires_course_id),
  foreign key (institution_id, course_id) references courses (institution_id, id),
  foreign key (institution_id, requires_course_id) references courses (institution_id, id),
  check (course_id <> requires_course_id)
);

create table registration_windows (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  period_id uuid not null,
  opens_at timestamptz not null,
  add_closes_at timestamptz not null,
  drop_closes_at timestamptz not null,
  min_credits numeric(5,2),
  max_credits numeric(5,2),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, period_id),
  foreign key (institution_id, period_id) references academic_periods (institution_id, id),
  check (add_closes_at > opens_at and drop_closes_at >= opens_at),
  check (max_credits is null or min_credits is null or max_credits >= min_credits)
);

-- Every add, drop and staff override, kept as history next to the dated enrollment rows.
create table registration_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  section_id uuid not null,
  action text not null check (action in ('add','drop','override_add','override_drop')),
  enrollment_id uuid,
  reason text,
  by_user uuid not null references users(id),
  request_key text,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, section_id) references sections (institution_id, id),
  foreign key (institution_id, enrollment_id) references enrollments (institution_id, id)
);

-- ───────────────────────── Vocational competencies ─────────────────────────
create table competencies (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  course_id uuid,
  program_id uuid,
  code text,
  title text not null,
  description text,
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, course_id) references courses (institution_id, id),
  foreign key (institution_id, program_id) references programs (institution_id, id),
  check (course_id is not null or program_id is not null)
);

-- Each judgement is a new row; the latest per learner and competency is the current outcome.
create table competency_assessments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  competency_id uuid not null,
  person_id uuid not null,
  section_id uuid,
  outcome text not null check (outcome in ('competent','not_yet_competent')),
  evidence text,
  assessed_on date not null,
  assessed_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, competency_id) references competencies (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, section_id) references sections (institution_id, id)
);
create index competency_assessments_idx on competency_assessments (institution_id, person_id, competency_id, created_at desc);

-- ───────────────────────── Admissions ─────────────────────────
create table admission_cycles (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  campus_id uuid not null,
  program_id uuid,
  opens_on date not null,
  closes_on date not null,
  status text not null default 'draft' check (status in ('draft','open','closed')),
  capacity int check (capacity is null or capacity > 0),
  instructions text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  foreign key (institution_id, program_id) references programs (institution_id, id),
  check (closes_on >= opens_on)
);

-- Applicants sign in with their own account; there is no lookup by name, ID or birth date.
create table applications (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  cycle_id uuid not null,
  applicant_user_id uuid not null references users(id),
  given_name text not null,
  family_name text not null,
  local_name text,
  birth_date date,
  email text,
  phone text,
  guardian_name text,
  guardian_phone text,
  previous_school text,
  statement text,
  status text not null default 'draft' check (status in ('draft','submitted','under_review','accepted','waitlisted','rejected','withdrawn','enrolled')),
  submitted_at timestamptz,
  decided_by uuid references users(id),
  decided_at timestamptz,
  decision_note text,
  student_person_id uuid,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, cycle_id) references admission_cycles (institution_id, id),
  foreign key (institution_id, student_person_id) references people (institution_id, id)
);
create unique index applications_one_per_cycle on applications (institution_id, cycle_id, applicant_user_id) where status <> 'withdrawn';

create table application_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  application_id uuid not null,
  from_status text,
  to_status text not null,
  note text,
  by_user uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, application_id) references applications (institution_id, id)
);

-- ───────────────────────── Guardian visibility of results ─────────────────────────
alter table guardian_links add column can_view_results boolean not null default true;

-- ───────────────────────── Module defaults for existing institutions ─────────────────────────
-- Absent module keys mean "on". Switch off the modules a template does not normally use so
-- existing institutions only gain what fits them; directors can turn any module on in settings.
update institutions set modules = modules
  || case when type = 'university' then '{}'::jsonb else '{"registration": false}'::jsonb end
  || case when type = 'vocational' then '{}'::jsonb else '{"competencies": false}'::jsonb end
  || '{"admissions": false}'::jsonb;

-- ───────────────────────── Row-level security for the new tables ─────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'grading_schemes','grade_bands','assessments','assessment_results','result_amendments',
    'submissions','submission_files','course_results','report_cards','promotion_runs',
    'promotion_decisions','course_prerequisites','registration_windows','registration_events',
    'competencies','competency_assessments','admission_cycles','applications','application_events'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format(
      'create policy tenant_isolation on %I for all to tamdan_app using (institution_id = app_institution_id()) with check (institution_id = app_institution_id())', t);
    execute format('grant select, insert, update, delete on %I to tamdan_app', t);
  end loop;
end $$;
