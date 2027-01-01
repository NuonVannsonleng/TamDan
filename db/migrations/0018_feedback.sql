-- What people tell TamDan about TamDan (src/server/services/feedback.ts). It goes to the platform operator,
-- who sees the institution and the sender's roles, never the name.
create table feedback (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id),
  roles text[] not null default '{}',
  kind text not null check (kind in ('problem','idea','praise')),
  message text not null check (length(message) between 3 and 2000),
  page text check (length(page) <= 200),       -- where the person was, without the ids of records
  device text check (length(device) <= 60),
  locale text not null,
  request_key text not null,
  status text not null default 'open' check (status in ('open','answered','closed')),
  reply text check (length(reply) between 1 and 2000),
  decided_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  unique (institution_id, id),
  unique (user_id, request_key),
  check ((status = 'answered') = (reply is not null)),
  check ((status = 'open') = (decided_at is null))
);
create index feedback_open on feedback (created_at) where status = 'open';
create index feedback_user on feedback (user_id, created_at desc);

alter table feedback enable row level security;
create policy tenant_isolation on feedback for all to tamdan_app
  using (institution_id = app_institution_id()) with check (institution_id = app_institution_id());
-- Workspace code never touches it: a school must not read what its people write to TamDan.
revoke all on feedback from tamdan_app;
