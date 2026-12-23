-- Families pay an invoice by KHQR. The money goes from the payer's bank straight to the institution's
-- own account; TamDan never holds it. TamDan makes the code, asks the National Bank's Bakong system
-- whether it was paid, and only then records an ordinary payment with its receipt.
alter table finance_settings
  add column khqr_enabled boolean not null default false,
  add column khqr_account text check (length(khqr_account) <= 32),        -- Bakong account id, name@bank
  add column khqr_name text check (length(khqr_name) <= 25),              -- shown in the payer's bank app
  add column khqr_city text check (length(khqr_city) <= 15),
  add column khqr_merchant_id text check (length(khqr_merchant_id) <= 32), -- corporate merchants only
  add column khqr_bank text check (length(khqr_bank) <= 32),
  add constraint khqr_complete check (not khqr_enabled or (khqr_account is not null and khqr_name is not null)),
  add constraint khqr_merchant_pair check ((khqr_merchant_id is null) = (khqr_bank is null));

alter table payments drop constraint payments_method_check;
alter table payments add constraint payments_method_check check (method in ('cash','bank_transfer','card_terminal','mobile_wallet','cheque','khqr','other'));
alter table reconciliations drop constraint if exists reconciliations_method_check;
alter table reconciliations add constraint reconciliations_method_check check (method in ('cash','bank_transfer','card_terminal','mobile_wallet','cheque','khqr','other'));

create table online_payments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,                          -- the learner
  invoice_id uuid not null,
  currency text not null check (currency in ('USD','KHR')),
  amount_minor bigint not null check (amount_minor > 0),
  provider text not null check (provider in ('bakong','simulated')),
  account text not null,                            -- where this code sends the money
  qr text not null,
  md5 text not null unique,                         -- how Bakong recognises the code
  expires_at timestamptz not null,                  -- the code can't be scanned after this
  check_until timestamptz not null,                 -- a payment made just before may be reported late
  request_key text not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  -- waiting: not reported as paid yet. paid: recorded, see payment_id. review: money arrived but could
  -- not be recorded; a person decides. resolved: a person has dealt with it outside TamDan.
  status text not null default 'waiting' check (status in ('waiting','paid','review','resolved','expired')),
  last_checked_at timestamptz,
  next_check_at timestamptz not null default now(),
  test_paid_at timestamptz,                         -- simulated provider only
  bank_reference text,
  payer_account text,                               -- finance staff only
  received_at timestamptz,
  received_minor bigint,
  received_currency text,
  payment_id uuid,
  review_reason text,
  resolution_note text,
  resolved_by uuid references users(id),
  resolved_at timestamptz,
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, invoice_id, person_id, currency) references invoices (institution_id, id, person_id, currency),
  foreign key (institution_id, payment_id) references payments (institution_id, id),
  check ((status = 'paid') = (payment_id is not null)),
  check (status not in ('paid','review','resolved') or received_at is not null),
  check (status <> 'resolved' or (resolution_note is not null and resolved_at is not null)),
  check (test_paid_at is null or provider = 'simulated')
);
-- One bank transfer is counted once, whatever happens.
create unique index online_payments_bank_reference on online_payments (provider, bank_reference) where bank_reference is not null;
create index online_payments_due_idx on online_payments (next_check_at) where status = 'waiting';
create index online_payments_person_idx on online_payments (institution_id, person_id, created_at desc);

alter table online_payments enable row level security;
create policy tenant_isolation on online_payments for all to tamdan_app using (institution_id = app_institution_id()) with check (institution_id = app_institution_id());
revoke all on online_payments from tamdan_app;
grant select, insert on online_payments to tamdan_app;
-- What was asked for never changes: not the amount, the invoice, the account or the code.
grant update (status, last_checked_at, next_check_at, test_paid_at, bank_reference, payer_account, received_at, received_minor, received_currency,
              payment_id, review_reason, resolution_note, resolved_by, resolved_at) on online_payments to tamdan_app;
-- New codes need the fees module in the plan. Money that has arrived is always recorded or reviewed.
create trigger plan_guard before insert on online_payments for each row execute function plan_guard('fees');
