-- Two-step sign-in: a password and a code from an authenticator app (RFC 6238), with one-time recovery codes.
-- Workspace code (tamdan_app) has no access to these tables: only the sign-in service reads them.
create table user_two_step (
  user_id uuid primary key references users(id) on delete cascade,
  secret text not null,                 -- encrypted, see src/server/auth/secret-box.ts
  confirmed_at timestamptz,             -- null while the person is still setting it up
  last_step bigint not null default 0,  -- the time step of the last code used: no code works twice
  created_at timestamptz not null default now()
);
create table user_recovery_codes (
  user_id uuid not null references user_two_step(user_id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  primary key (user_id, code_hash)
);
alter table user_two_step enable row level security;
alter table user_recovery_codes enable row level security;

-- Between the password and the code there is no session, only a short-lived token with few tries.
alter table auth_tokens drop constraint auth_tokens_kind_check;
alter table auth_tokens add constraint auth_tokens_kind_check check (kind in ('verify_email','reset_password','two_step'));
alter table auth_tokens add column attempts int not null default 0;

-- An owner can require it from everyone who manages people or money.
alter table institutions add column two_step_required boolean not null default false;
