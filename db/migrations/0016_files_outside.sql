-- Photos and uploads can live in a private file store instead of the database (src/server/files.ts).
-- A row holds either the file itself or its key in the store. Which one is chosen when the file is added,
-- so both kinds can exist side by side while older files are moved.
alter table submission_files alter column data drop not null;
alter table submission_files add column file_key text unique, add constraint submission_files_one_place check (num_nonnulls(data, file_key) = 1);
alter table announcement_photos alter column data drop not null;
alter table announcement_photos add column file_key text unique, add constraint announcement_photos_one_place check (num_nonnulls(data, file_key) = 1);

alter table institution_verifications add column document_key text unique;
do $$
declare c text;
begin
  select conname into strict c from pg_constraint
   where conrelid = 'institution_verifications'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%document IS NOT NULL%';
  execute format('alter table institution_verifications drop constraint %I', c);
end $$;
alter table institution_verifications add constraint institution_verifications_one_place
  check (num_nonnulls(document, document_key) = case when status = 'open' then 1 else 0 end);

-- Every file ever put into the store, written before the upload begins. A key that no row uses is a
-- leftover (a refused form, a post taken back, a deleted institution) and is cleaned up.
create table stored_files (
  key text primary key,
  bytes int not null check (bytes between 1 and 5000000),
  created_at timestamptz not null default clock_timestamp()
);
create index stored_files_created_idx on stored_files (created_at);
-- Only the server itself reads this list, never workspace code.
alter table stored_files enable row level security;
