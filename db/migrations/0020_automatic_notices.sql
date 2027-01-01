-- Notices that TamDan sends by itself (src/server/services/auto-notices.ts). Off until the school turns them on.
alter table institutions add column auto_notices text[] not null default '{}'
  check (auto_notices <@ array['absence','invoices','news']);

-- What a family was last told about one learner's day, so they hear about an absence once, and about its
-- correction only if they had heard of the absence.
create table absence_notices (
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  date date not null,
  told text not null default 'absent' check (told in ('absent','corrected')),
  updated_at timestamptz not null default now(),
  primary key (institution_id, person_id, date),
  foreign key (institution_id, person_id) references people (institution_id, id) on delete cascade
);
alter table absence_notices enable row level security;
create policy tenant_isolation on absence_notices for all to tamdan_app
  using (institution_id = app_institution_id()) with check (institution_id = app_institution_id());
grant select, insert, update, delete on absence_notices to tamdan_app;
create trigger plan_guard before insert or update on absence_notices for each row execute function plan_guard('attendance');
