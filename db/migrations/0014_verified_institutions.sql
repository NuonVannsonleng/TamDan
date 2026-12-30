-- The blue tick: the platform operator has checked that an institution is what it says it is.
-- The tick belongs to the checked name. It is worked out, never stored: when the institution changes its
-- name, the tick is gone until TamDan checks again.
create table institution_verifications (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  institution_name text not null,                    -- the name that was checked
  registration_number text not null check (length(registration_number) between 2 and 80),
  issuer text not null check (length(issuer) between 2 and 120),
  contact text not null check (length(contact) between 5 and 160),
  -- Photo of the registration document. Only the operator can open it, and it is deleted with the decision.
  document bytea check (octet_length(document) <= 2000000),
  status text not null default 'open' check (status in ('open','verified','declined','withdrawn','removed','replaced')),
  reply text,
  requested_by uuid references users(id) on delete set null,
  decided_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  removed_at timestamptz,
  unique (institution_id, id),
  check ((status = 'open') = (document is not null)),
  check ((status = 'open') = (decided_at is null)),
  check ((status = 'removed') = (removed_at is not null)),
  check (status not in ('declined','removed') or reply is not null)
);
create unique index institution_verifications_one_open on institution_verifications (institution_id) where status = 'open';
create unique index institution_verifications_one_verified on institution_verifications (institution_id) where status = 'verified';

alter table institution_verifications enable row level security;
create policy tenant_isolation on institution_verifications for all to tamdan_app
  using (institution_id = app_institution_id()) with check (institution_id = app_institution_id());
revoke all on institution_verifications from tamdan_app;
-- Workspace code reads its own requests, never the document, and changes nothing.
grant select (id, institution_id, institution_name, registration_number, issuer, contact, status, reply, created_at, decided_at, removed_at)
  on institution_verifications to tamdan_app;

/* Since when this institution has the tick, or null. Everyone may know it, so it doesn't depend on who asks. */
create function institution_verified_at(p_institution uuid) returns timestamptz
language sql stable security definer set search_path = pg_catalog, public as $$
  select v.decided_at from institution_verifications v join institutions i on i.id = v.institution_id
   where v.institution_id = p_institution and v.status = 'verified' and v.institution_name = i.name
$$;
revoke all on function institution_verified_at(uuid) from public;
grant execute on function institution_verified_at(uuid) to tamdan_app;
