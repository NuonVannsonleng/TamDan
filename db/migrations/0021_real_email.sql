-- Real email. Messages about accounts wait here until the email service has taken them. Nothing is written
-- here while email is simulated: those go to dev_outbox. Server only, so no role gets a grant or a policy.
create table mail_queue (
  id uuid primary key default gen_random_uuid(),
  to_email text not null,
  locale text not null,
  -- Message keys, rendered in the reader's language when the email is sent.
  subject text not null,
  body text not null,
  params jsonb not null default '{}',
  -- May hold a one-time token, so it is removed as soon as the email is sent or given up.
  link text,
  status text not null default 'waiting' check (status in ('waiting','sent','failed')),
  reason text,
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  give_up_at timestamptz not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (status = 'waiting' or link is null)
);
create index mail_queue_due_idx on mail_queue (next_attempt_at) where status = 'waiting';
create index mail_queue_to_idx on mail_queue (to_email, created_at);
alter table mail_queue enable row level security;
revoke all on mail_queue from tamdan_app;

alter table dev_outbox add column params jsonb not null default '{}';
