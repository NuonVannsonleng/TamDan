-- Phase 3: workforce and finance (spec section 8).
-- Same rules as earlier phases: institution_id on every row, composite foreign keys, RLS.
-- Money is stored in integer minor units (bigint) next to an explicit ISO currency code.
-- Issued financial records are append-only: the workspace role has no UPDATE or DELETE privilege
-- on them, so a payment, receipt, adjustment or reversal can only be followed by a linked record.
-- TamDan ships no pay formula, tax rule or statutory leave entitlement; institutions enter their own.

-- ───────────────────────── Leave and cover ─────────────────────────
create table workforce_settings (
  institution_id uuid primary key references institutions(id) on delete cascade,
  leave_year_start_month int not null default 1 check (leave_year_start_month between 1 and 12),
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);

create table leave_types (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  is_paid boolean not null default true,
  allowance_days numeric(5,1) check (allowance_days is null or allowance_days >= 0), -- null = no limit set
  reason_required boolean not null default false,
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id)
);
create unique index leave_types_name_uq on leave_types (institution_id, lower(name)) where archived_at is null;

-- Per-person allowance for one leave year; replaces the type's default for that year.
create table leave_allowances (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  leave_type_id uuid not null,
  leave_year int not null,                   -- calendar year in which the leave year starts
  days numeric(5,1) not null check (days >= 0),
  note text,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, person_id, leave_type_id, leave_year),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, leave_type_id) references leave_types (institution_id, id)
);

create table leave_requests (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  leave_type_id uuid not null,
  start_date date not null,
  end_date date not null,
  day_part text not null default 'full' check (day_part in ('full','am','pm')),
  leave_year int not null,
  days numeric(5,1) not null check (days > 0),
  reason text,                               -- private: requester and leave.manage only
  status text not null default 'pending' check (status in ('pending','approved','declined','withdrawn','cancelled')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  decision_note text,
  submitted_by uuid not null references users(id),
  request_key text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, leave_type_id) references leave_types (institution_id, id),
  check (end_date >= start_date),
  check (day_part = 'full' or start_date = end_date)
);
create index leave_requests_person_idx on leave_requests (institution_id, person_id, start_date);
create index leave_requests_status_idx on leave_requests (institution_id, status, start_date);

-- The working days a request covers, fixed when it is submitted (working days minus holidays).
create table leave_request_days (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  request_id uuid not null,
  person_id uuid not null,
  date date not null,
  portion numeric(2,1) not null default 1 check (portion in (0.5, 1)),
  unique (institution_id, id),
  unique (institution_id, request_id, date),
  foreign key (institution_id, request_id) references leave_requests (institution_id, id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id)
);
create index leave_request_days_date_idx on leave_request_days (institution_id, date, person_id);

create table leave_request_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  request_id uuid not null,
  from_status text,
  to_status text not null,
  note text,
  by_user uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  foreign key (institution_id, request_id) references leave_requests (institution_id, id)
);

-- A substitute for one class session. It gives access to that session's register only.
create table cover_assignments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  session_id uuid not null,
  absent_person_id uuid not null,
  cover_person_id uuid not null,
  leave_request_id uuid,
  status text not null default 'assigned' check (status in ('assigned','cancelled')),
  note text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  cancelled_by uuid references users(id),
  cancelled_at timestamptz,
  cancel_reason text,
  unique (institution_id, id),
  foreign key (institution_id, session_id) references class_sessions (institution_id, id),
  foreign key (institution_id, absent_person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, cover_person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, leave_request_id) references leave_requests (institution_id, id),
  check (absent_person_id <> cover_person_id)
);
create unique index cover_assignments_active_uq on cover_assignments (institution_id, session_id, absent_person_id) where status = 'assigned';
create index cover_assignments_cover_idx on cover_assignments (institution_id, cover_person_id) where status = 'assigned';

-- ───────────────────────── Staff attendance ─────────────────────────
create table staff_attendance (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  date date not null,
  status text not null check (status in ('present','late','half_day','absent','on_leave')),
  check_in time,
  check_out time,
  note text,
  version int not null default 1,
  recorded_by uuid not null references users(id),
  recorded_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, person_id, date),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id),
  check (check_out is null or check_in is null or check_out > check_in)
);
create index staff_attendance_date_idx on staff_attendance (institution_id, date);

create table staff_attendance_changes (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  entry_id uuid not null,
  old_values jsonb not null,                 -- status, check_in, check_out
  new_values jsonb not null,
  reason text not null check (length(trim(reason)) > 0),
  changed_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  foreign key (institution_id, entry_id) references staff_attendance (institution_id, id)
);

-- ───────────────────────── Contracts ─────────────────────────
-- Terms of a signed contract are never edited: an amendment is a new contract that supersedes it.
create table employment_contracts (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  reference text not null,
  job_title text not null,
  employment_type text not null check (employment_type in ('full_time','part_time','contract','volunteer','other')),
  start_date date not null,
  end_date date,
  hours_per_week numeric(5,2) check (hours_per_week is null or hours_per_week between 0 and 168),
  pay_basis text not null default 'monthly' check (pay_basis in ('monthly','daily','hourly','none')),
  pay_amount_minor bigint check (pay_amount_minor is null or pay_amount_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  terms text,
  status text not null default 'draft' check (status in ('draft','signed','cancelled')),
  signed_on date,
  supersedes_id uuid,
  end_reason text,
  version int not null default 1,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, supersedes_id) references employment_contracts (institution_id, id),
  check (end_date is null or end_date >= start_date),
  check ((pay_basis = 'none') = (pay_amount_minor is null))
);
create unique index employment_contracts_ref_uq on employment_contracts (institution_id, lower(reference)) where status <> 'cancelled';
create index employment_contracts_person_idx on employment_contracts (institution_id, person_id, start_date);

-- ───────────────────────── Payroll export ─────────────────────────
-- Components are named and valued by the institution; percentages apply to base pay only.
create table pay_components (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('earning','deduction')),
  method text not null check (method in ('fixed','percent')),
  amount_minor bigint check (amount_minor is null or amount_minor >= 0),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  percent_bp int check (percent_bp is null or percent_bp between 0 and 100000), -- 100 = 1.00%
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  check ((method = 'fixed' and amount_minor is not null and currency is not null and percent_bp is null)
      or (method = 'percent' and percent_bp is not null and amount_minor is null))
);
create unique index pay_components_name_uq on pay_components (institution_id, lower(name)) where archived_at is null;

create table employee_pay_components (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  component_id uuid not null,
  amount_minor bigint check (amount_minor is null or amount_minor >= 0), -- overrides a fixed component
  percent_bp int check (percent_bp is null or percent_bp between 0 and 100000), -- overrides a percent component
  start_date date not null,
  end_date date,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, component_id) references pay_components (institution_id, id),
  check (end_date is null or end_date >= start_date - 1)
);
create unique index employee_pay_components_open_uq on employee_pay_components (institution_id, person_id, component_id) where end_date is null;

create table payroll_runs (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  period_start date not null,
  period_end date not null,
  pay_date date,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'draft' check (status in ('draft','in_review','approved','cancelled')),
  prepared_by uuid not null references users(id),
  submitted_by uuid references users(id),
  submitted_at timestamptz,
  approved_by uuid references users(id),
  approved_at timestamptz,
  review_note text,
  last_exported_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  check (period_end >= period_start)
);

-- One line per employee: a snapshot of names, contract terms, days and amounts.
create table payroll_lines (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  run_id uuid not null,
  person_id uuid not null,
  contract_id uuid not null,
  employee_number text not null,
  display_name text not null,
  pay_basis text not null check (pay_basis in ('monthly','daily','hourly')),
  rate_minor bigint not null check (rate_minor >= 0),
  units numeric(7,2) check (units is null or units >= 0), -- days or hours; null for monthly pay
  base_minor bigint not null check (base_minor >= 0),
  days_present numeric(5,1) not null default 0,
  days_absent numeric(5,1) not null default 0,
  paid_leave_days numeric(5,1) not null default 0,
  unpaid_leave_days numeric(5,1) not null default 0,
  items jsonb not null default '[]'::jsonb,  -- [{ name, kind, amountMinor, source: 'component'|'manual', reason? }]
  gross_minor bigint not null check (gross_minor >= 0),
  deductions_minor bigint not null check (deductions_minor >= 0),
  net_minor bigint not null,
  note text,
  unique (institution_id, id),
  unique (institution_id, run_id, person_id),
  foreign key (institution_id, run_id) references payroll_runs (institution_id, id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, contract_id) references employment_contracts (institution_id, id),
  check (net_minor = gross_minor - deductions_minor)
);

-- ───────────────────────── Fees: plans, scholarships, invoices ─────────────────────────
create table finance_settings (
  institution_id uuid primary key references institutions(id) on delete cascade,
  payment_instructions text,                 -- how to pay; printed on invoices
  receipt_note text,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);

-- Gap-free numbering per institution and document kind (row-locked while a number is taken).
create table document_counters (
  institution_id uuid not null references institutions(id) on delete cascade,
  kind text not null check (kind in ('invoice','receipt','adjustment','reversal','reconciliation')),
  next_value bigint not null default 1 check (next_value > 0),
  primary key (institution_id, kind)
);

create table fee_plans (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  period_id uuid,
  program_id uuid,
  status text not null default 'draft' check (status in ('draft','active','archived')),
  description text,
  version int not null default 1,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, period_id) references academic_periods (institution_id, id),
  foreign key (institution_id, program_id) references programs (institution_id, id)
);

create table fee_plan_items (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  plan_id uuid not null,
  label text not null,
  amount_minor bigint not null check (amount_minor > 0),
  scholarship_applies boolean not null default true,
  sort int not null default 0,
  unique (institution_id, id),
  foreign key (institution_id, plan_id) references fee_plans (institution_id, id)
);

-- Payment schedule as shares of the invoice total; the shares of a plan add up to 10000 (100%).
create table fee_plan_installments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  plan_id uuid not null,
  due_date date not null,
  share_bp int not null check (share_bp between 1 and 10000),
  unique (institution_id, id),
  unique (institution_id, plan_id, due_date),
  foreign key (institution_id, plan_id) references fee_plans (institution_id, id)
);

create table scholarships (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('percent','fixed')),
  percent_bp int check (percent_bp is null or percent_bp between 1 and 10000),
  amount_minor bigint check (amount_minor is null or amount_minor > 0),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  check ((kind = 'percent' and percent_bp is not null and amount_minor is null)
      or (kind = 'fixed' and amount_minor is not null and currency is not null and percent_bp is null))
);
create unique index scholarships_name_uq on scholarships (institution_id, lower(name)) where archived_at is null;

-- An award applies to invoices issued between its dates. Ending it never changes issued invoices.
create table scholarship_awards (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  scholarship_id uuid not null,
  person_id uuid not null,
  start_date date not null,
  end_date date,
  reason text not null check (length(trim(reason)) > 0),
  awarded_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  ended_by uuid references users(id),
  ended_at timestamptz,
  end_reason text,
  unique (institution_id, id),
  foreign key (institution_id, scholarship_id) references scholarships (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  check (end_date is null or end_date >= start_date - 1)
);
create unique index scholarship_awards_open_uq on scholarship_awards (institution_id, scholarship_id, person_id) where end_date is null;

-- Issued directly from a preview; there is no editable draft. After issue only voiding is possible.
create table invoices (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  number text not null,
  person_id uuid not null,
  campus_id uuid not null,
  student_name text not null,                -- as issued
  student_number text not null,
  fee_plan_id uuid,
  description text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  total_minor bigint not null check (total_minor >= 0),
  issued_on date not null,
  status text not null default 'issued' check (status in ('issued','void')),
  note text,
  request_key text,
  issued_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  voided_by uuid references users(id),
  voided_at timestamptz,
  void_reason text,
  unique (institution_id, id),
  unique (institution_id, number),
  unique (institution_id, request_key),
  unique (institution_id, id, person_id, currency), -- target of the allocation foreign key
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  foreign key (institution_id, fee_plan_id) references fee_plans (institution_id, id),
  check (status = 'issued' or (voided_by is not null and voided_at is not null and length(trim(coalesce(void_reason, ''))) > 0))
);
-- A learner is billed once per fee plan unless the earlier invoice was voided.
create unique index invoices_plan_once_uq on invoices (institution_id, fee_plan_id, person_id) where status = 'issued' and fee_plan_id is not null;
create index invoices_person_idx on invoices (institution_id, person_id, issued_on);

create table invoice_lines (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  invoice_id uuid not null,
  kind text not null check (kind in ('charge','scholarship')),
  description text not null,
  amount_minor bigint not null,              -- charges positive, scholarships negative
  award_id uuid,
  sort int not null default 0,
  unique (institution_id, id),
  foreign key (institution_id, invoice_id) references invoices (institution_id, id),
  foreign key (institution_id, award_id) references scholarship_awards (institution_id, id),
  check ((kind = 'charge' and amount_minor > 0) or (kind = 'scholarship' and amount_minor < 0))
);
create index invoice_lines_invoice_idx on invoice_lines (institution_id, invoice_id);

create table invoice_installments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  invoice_id uuid not null,
  due_date date not null,
  amount_minor bigint not null check (amount_minor >= 0),
  unique (institution_id, id),
  unique (institution_id, invoice_id, due_date),
  foreign key (institution_id, invoice_id) references invoices (institution_id, id)
);

-- Linked credit or extra charge after issue. The original invoice stays as it was.
create table invoice_adjustments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  number text not null,
  invoice_id uuid not null,
  kind text not null check (kind in ('credit','charge')),
  amount_minor bigint not null check (amount_minor > 0),
  reason text not null check (length(trim(reason)) > 0),
  adjusted_on date not null,
  request_key text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, number),
  unique (institution_id, request_key),
  foreign key (institution_id, invoice_id) references invoices (institution_id, id)
);
create index invoice_adjustments_invoice_idx on invoice_adjustments (institution_id, invoice_id);

-- ───────────────────────── Payments, receipts, reversals, reconciliation ─────────────────────────
-- TamDan records money received elsewhere (cash desk, bank). It never moves money.
-- Each payment is its own receipt; the snapshot holds the balances shown on it.
create table payments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  receipt_number text not null,
  person_id uuid not null,
  campus_id uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor > 0),
  method text not null check (method in ('cash','bank_transfer','card_terminal','mobile_wallet','cheque','other')),
  reference text,
  payer_name text,
  received_on date not null,
  note text,
  snapshot jsonb not null,
  request_key text not null,
  recorded_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, receipt_number),
  unique (institution_id, request_key),
  unique (institution_id, id, person_id, currency),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);
create index payments_received_idx on payments (institution_id, received_on);
create index payments_person_idx on payments (institution_id, person_id);

-- person_id and currency are repeated so the database refuses to apply a payment to another
-- learner's invoice or to an invoice in another currency.
create table payment_allocations (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  payment_id uuid not null,
  invoice_id uuid not null,
  person_id uuid not null,
  currency text not null,
  amount_minor bigint not null check (amount_minor > 0),
  unique (institution_id, id),
  unique (institution_id, payment_id, invoice_id),
  foreign key (institution_id, payment_id, person_id, currency) references payments (institution_id, id, person_id, currency),
  foreign key (institution_id, invoice_id, person_id, currency) references invoices (institution_id, id, person_id, currency)
);
create index payment_allocations_invoice_idx on payment_allocations (institution_id, invoice_id);

-- Reverses a whole payment, once. The payment and its receipt stay on record.
create table payment_reversals (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  number text not null,
  payment_id uuid not null,
  reason text not null check (length(trim(reason)) > 0),
  reversed_on date not null,
  reversed_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, number),
  unique (institution_id, payment_id),
  foreign key (institution_id, payment_id) references payments (institution_id, id)
);

-- Counted cash or a bank statement compared with recorded payments of one method and currency.
create table reconciliations (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  number text not null,
  campus_id uuid,                            -- null = all campuses
  method text not null check (method in ('cash','bank_transfer','card_terminal','mobile_wallet','cheque','other')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  period_from date not null,
  period_to date not null,
  expected_minor bigint not null,
  counted_minor bigint not null,
  difference_minor bigint generated always as (counted_minor - expected_minor) stored,
  statement_reference text,
  note text,
  request_key text not null,
  closed_by uuid not null references users(id),
  closed_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, number),
  unique (institution_id, request_key),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  check (period_to >= period_from),
  check (counted_minor = expected_minor or length(trim(coalesce(note, ''))) > 0)
);

-- Each payment and each reversal is reconciled at most once.
create table reconciliation_items (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  reconciliation_id uuid not null,
  payment_id uuid,
  reversal_id uuid,
  amount_minor bigint not null,              -- payments positive, reversals negative
  unique (institution_id, id),
  unique (institution_id, payment_id),
  unique (institution_id, reversal_id),
  foreign key (institution_id, reconciliation_id) references reconciliations (institution_id, id),
  foreign key (institution_id, payment_id) references payments (institution_id, id),
  foreign key (institution_id, reversal_id) references payment_reversals (institution_id, id),
  check ((payment_id is not null and reversal_id is null and amount_minor > 0)
      or (payment_id is null and reversal_id is not null and amount_minor < 0))
);

-- ───────────────────────── Guardian visibility of fees ─────────────────────────
-- Off by default: staff decide per link who may see a learner's fees.
alter table guardian_links add column can_view_fees boolean not null default false;

-- ───────────────────────── Module defaults for existing institutions ─────────────────────────
-- Absent keys mean "on", so switch the new modules off explicitly. The owner turns them on.
update institutions set modules = modules
  || '{"leave": false, "staffAttendance": false, "contracts": false, "payroll": false, "fees": false}'::jsonb;

-- ───────────────────────── Row-level security and privileges ─────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'workforce_settings','leave_types','leave_allowances','leave_requests','leave_request_days','leave_request_events',
    'cover_assignments','staff_attendance','staff_attendance_changes','employment_contracts','pay_components',
    'employee_pay_components','payroll_runs','payroll_lines','finance_settings','document_counters','fee_plans',
    'fee_plan_items','fee_plan_installments','scholarships','scholarship_awards','invoices','invoice_lines',
    'invoice_installments','invoice_adjustments','payments','payment_allocations','payment_reversals',
    'reconciliations','reconciliation_items'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format(
      'create policy tenant_isolation on %I for all to tamdan_app using (institution_id = app_institution_id()) with check (institution_id = app_institution_id())', t);
    execute format('revoke all on %I from tamdan_app', t);
    execute format('grant select, insert on %I to tamdan_app', t);
  end loop;

  -- Editable working records.
  foreach t in array array[
    'workforce_settings','leave_types','leave_allowances','staff_attendance','pay_components',
    'employee_pay_components','finance_settings','scholarships','payroll_runs','payroll_lines',
    'fee_plans','fee_plan_items','fee_plan_installments'
  ] loop
    execute format('grant update, delete on %I to tamdan_app', t);
  end loop;
end $$;

-- Records that change state but are never deleted. Only the named columns can change.
grant update (status, decided_by, decided_at, decision_note, version) on leave_requests to tamdan_app;
grant update (status, cancelled_by, cancelled_at, cancel_reason) on cover_assignments to tamdan_app;
grant update on employment_contracts to tamdan_app;
grant update (end_date, ended_by, ended_at, end_reason) on scholarship_awards to tamdan_app;
grant update (status, voided_by, voided_at, void_reason) on invoices to tamdan_app;
grant update (next_value) on document_counters to tamdan_app;
-- Append-only for the workspace role (no UPDATE, no DELETE): leave_request_days,
-- leave_request_events, staff_attendance_changes, invoice_lines, invoice_installments,
-- invoice_adjustments, payments, payment_allocations, payment_reversals, reconciliations,
-- reconciliation_items.
