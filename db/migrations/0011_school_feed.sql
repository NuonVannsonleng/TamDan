-- School news as posts: photos, a heart, and taking a post back.
-- A heart is counted, but nobody is shown who gave it. There are no comments.
alter table announcements add column withdrawn_at timestamptz;

create table announcement_photos (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  announcement_id uuid not null,
  position int not null check (position between 0 and 3),
  alt text check (length(alt) <= 200),               -- describes the photo for people who can't see it
  width int not null check (width between 1 and 4000),
  height int not null check (height between 1 and 4000),
  data bytea not null check (octet_length(data) <= 2000000), -- JPEG without place, camera or other hidden data
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, announcement_id, position),
  foreign key (institution_id, announcement_id) references announcements (institution_id, id) on delete cascade
);

create table announcement_hearts (
  institution_id uuid not null references institutions(id) on delete cascade,
  announcement_id uuid not null,
  user_id uuid not null references users(id),
  created_at timestamptz not null default now(),
  primary key (institution_id, announcement_id, user_id),
  foreign key (institution_id, announcement_id) references announcements (institution_id, id) on delete cascade
);
create index announcements_feed_idx on announcements (institution_id, published_at desc, id desc) where kind = 'announcement' and withdrawn_at is null;

do $$
declare t text;
begin
  foreach t in array array['announcement_photos','announcement_hearts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant_isolation on %I for all to tamdan_app using (institution_id = app_institution_id()) with check (institution_id = app_institution_id())', t);
    execute format('revoke all on %I from tamdan_app', t);
    execute format('grant select, insert, delete on %I to tamdan_app', t);
    -- Only adding is refused in a read-only workspace: a photo can always be taken down.
    execute format('create trigger plan_guard before insert on %I for each row execute function plan_guard(%L)', t, 'core');
  end loop;
end $$;
drop trigger plan_guard on announcements;
create trigger plan_guard before insert or update or delete on announcements for each row execute function plan_guard('core', 'withdrawn_at');
