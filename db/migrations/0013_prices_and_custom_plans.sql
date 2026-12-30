-- New starting prices chosen by the product owner (2026-12-30): paid plans begin at USD 5 a month and a
-- year costs ten months. Only plans that still hold the old example prices change, so an operator's own
-- prices stay. Periods and invoices hold a copy of their terms: nobody's agreed price moves.
update plans set price_month_minor = n.month, price_year_minor = n.year, version = version + 1, updated_at = now()
  from (values ('starter', 2500, 25000, 500, 5000),
               ('growth', 7500, 75000, 1500, 15000),
               ('campus', 20000, 200000, 4000, 40000)) as n(code, old_month, old_year, month, year)
 where plans.code = n.code and plans.currency = 'USD' and plans.price_month_minor = n.old_month and plans.price_year_minor = n.old_year;

-- A custom plan is an ordinary plan that only one institution can see and choose.
alter table plans add column institution_id uuid references institutions(id) on delete cascade;
create index plans_institution_idx on plans (institution_id) where institution_id is not null;
drop policy workspace_read on plans;
create policy workspace_read on plans for select to tamdan_app using (institution_id is null or institution_id = app_institution_id());

-- What an owner asks for. The operator answers with a private plan or a reason.
create table custom_plan_requests (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  students int not null check (students between 1 and 1000000),
  campuses int not null check (campuses between 1 and 10000),
  billing_interval text not null check (billing_interval in ('month','year')),
  note text not null default '',
  status text not null default 'open' check (status in ('open','offered','declined','withdrawn')),
  plan_id uuid references plans(id) on delete cascade,
  reply text,
  requested_by uuid references users(id) on delete set null,
  closed_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  unique (institution_id, id),
  check ((status = 'open') = (closed_at is null)),
  check ((status = 'offered') = (plan_id is not null)),
  check (status <> 'declined' or reply is not null)
);
create unique index custom_plan_requests_one_open on custom_plan_requests (institution_id) where status = 'open';
create trigger keep_issued before update on custom_plan_requests for each row
  execute function keep_issued('status','plan_id','reply','closed_by','closed_at','requested_by');

alter table custom_plan_requests enable row level security;
create policy tenant_isolation on custom_plan_requests for all to tamdan_app
  using (institution_id = app_institution_id()) with check (institution_id = app_institution_id());
revoke all on custom_plan_requests from tamdan_app;
grant select on custom_plan_requests to tamdan_app;
