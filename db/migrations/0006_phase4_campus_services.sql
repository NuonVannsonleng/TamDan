-- Phase 4: campus services and communication (spec section 8).
-- Same rules as earlier phases: institution_id on every row, composite foreign keys, RLS.
-- Every module here is off until the institution owner turns it on.
-- History (stock movements, loan events, certificates, help messages, delivery attempts, consent)
-- is append-only for the workspace role; see the privileges at the end.

-- ───────────────────────── Roles and document numbers ─────────────────────────
alter table role_grants drop constraint role_grants_role_check;
alter table role_grants add constraint role_grants_role_check check (role in
  ('owner','director','registrar','hr_officer','teacher','staff','student','guardian','finance_officer','librarian','services_officer'));
alter table invitations drop constraint invitations_role_check;
alter table invitations add constraint invitations_role_check check (role in
  ('owner','director','registrar','hr_officer','teacher','staff','student','guardian','finance_officer','librarian','services_officer'));
alter table document_counters drop constraint document_counters_kind_check;
alter table document_counters add constraint document_counters_kind_check check (kind in
  ('invoice','receipt','adjustment','reversal','reconciliation','certificate','help'));

-- ───────────────────────── In-app notices ─────────────────────────
-- A notice is written by a workflow (results published, help reply, event cancelled) and shown only
-- in its recipients' inboxes. template_key is rendered in each reader's own language.
alter table announcements add column kind text not null default 'announcement' check (kind in ('announcement','notice'));
alter table announcements add column template_key text;
alter table announcements add column params jsonb not null default '{}'::jsonb;
alter table announcements add column link_path text check (link_path is null or link_path like '/%');
update announcements set kind = 'notice' where publish_key like 'results-published-%';

-- ───────────────────────── Library ─────────────────────────
-- Suggested, editable starting values; the institution sets its own lending rules.
create table library_settings (
  institution_id uuid primary key references institutions(id) on delete cascade,
  learner_loan_days int not null default 14 check (learner_loan_days between 1 and 365),
  learner_max_loans int not null default 3 check (learner_max_loans between 0 and 100),
  staff_loan_days int not null default 28 check (staff_loan_days between 1 and 365),
  staff_max_loans int not null default 10 check (staff_max_loans between 0 and 100),
  max_renewals int not null default 1 check (max_renewals between 0 and 20),
  hold_days int not null default 3 check (hold_days between 1 and 30),
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);

create table library_titles (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  author text,
  isbn text,
  publisher text,
  published_year int check (published_year is null or published_year between 1000 and 2200),
  language text,
  category text,
  description text,
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (institution_id, id)
);
create index library_titles_title_idx on library_titles (institution_id, lower(title));

create table library_copies (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  title_id uuid not null,
  campus_id uuid not null,
  code text not null check (length(trim(code)) > 0),        -- barcode or accession number
  shelf text,
  status text not null default 'active' check (status in ('active','lost','withdrawn')),  -- "on loan" is derived
  note text,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, id, title_id),
  foreign key (institution_id, title_id) references library_titles (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);
create unique index library_copies_code_uq on library_copies (institution_id, lower(code));
create index library_copies_title_idx on library_copies (institution_id, title_id);

create table library_loans (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  copy_id uuid not null,
  person_id uuid not null,
  borrower_kind text not null check (borrower_kind in ('learner','employee')),
  loaned_on date not null,
  due_on date not null,
  renewals int not null default 0,
  closed_on date,
  outcome text check (outcome in ('returned','lost')),
  request_key text not null,
  loaned_by uuid not null references users(id),
  closed_by uuid references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, copy_id) references library_copies (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  check (due_on >= loaned_on),
  check ((closed_on is null) = (outcome is null))
);
-- A copy can be with one borrower at a time, whatever two librarians do at once.
create unique index library_loans_open_uq on library_loans (institution_id, copy_id) where closed_on is null;
create index library_loans_person_idx on library_loans (institution_id, person_id);

create table library_loan_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  loan_id uuid not null,
  kind text not null check (kind in ('loaned','renewed','returned','lost','found')),
  due_on date,
  note text,
  by_user_id uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  foreign key (institution_id, loan_id) references library_loans (institution_id, id)
);

create table library_holds (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  title_id uuid not null,
  person_id uuid not null,
  status text not null default 'waiting' check (status in ('waiting','ready','fulfilled','cancelled','expired')),
  copy_id uuid,                              -- set aside for this person while 'ready'
  ready_until date,
  requested_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  created_by uuid not null references users(id),
  unique (institution_id, id),
  foreign key (institution_id, title_id) references library_titles (institution_id, id),
  foreign key (institution_id, copy_id, title_id) references library_copies (institution_id, id, title_id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  check (status <> 'ready' or (copy_id is not null and ready_until is not null))
);
create unique index library_holds_person_uq on library_holds (institution_id, title_id, person_id) where status in ('waiting','ready');
create unique index library_holds_copy_uq on library_holds (institution_id, copy_id) where status = 'ready';

-- ───────────────────────── Inventory ─────────────────────────
create table inventory_locations (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  campus_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);
create unique index inventory_locations_name_uq on inventory_locations (institution_id, campus_id, lower(name)) where archived_at is null;

create table inventory_items (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  code text,
  category text,
  kind text not null check (kind in ('stock','asset')),     -- counted stock, or individually tagged things
  unit text not null default 'piece',
  reorder_level int check (reorder_level is null or reorder_level >= 0),
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, id, kind)
);
create unique index inventory_items_code_uq on inventory_items (institution_id, lower(code)) where code is not null and archived_at is null;

-- Quantity on hand is always the sum of movements, never a stored number that can drift.
create table inventory_movements (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  item_id uuid not null,
  item_kind text not null default 'stock' check (item_kind = 'stock'),
  location_id uuid not null,
  kind text not null check (kind in ('receive','issue','return','transfer_in','transfer_out','count_correction')),
  quantity int not null check (quantity <> 0),             -- signed: + adds stock, - removes it
  person_id uuid,                                          -- who received or returned the items
  reason text,
  transfer_id uuid,                                        -- same value on both halves of a transfer
  moved_on date not null,
  request_key text not null,
  recorded_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, request_key, kind),
  foreign key (institution_id, item_id, item_kind) references inventory_items (institution_id, id, kind),
  foreign key (institution_id, location_id) references inventory_locations (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  check ((kind in ('receive','return','transfer_in') and quantity > 0)
      or (kind in ('issue','transfer_out') and quantity < 0)
      or kind = 'count_correction'),
  check (kind <> 'count_correction' or length(trim(coalesce(reason, ''))) > 0),
  check ((kind in ('transfer_in','transfer_out')) = (transfer_id is not null))
);
create index inventory_movements_item_idx on inventory_movements (institution_id, item_id, location_id);

create table inventory_assets (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  item_id uuid not null,
  item_kind text not null default 'asset' check (item_kind = 'asset'),
  location_id uuid not null,
  tag text not null check (length(trim(tag)) > 0),
  serial_number text,
  condition text not null default 'good' check (condition in ('good','fair','damaged')),
  status text not null default 'in_service' check (status in ('in_service','repair','lost','retired')), -- "assigned" is derived
  note text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, item_id, item_kind) references inventory_items (institution_id, id, kind),
  foreign key (institution_id, location_id) references inventory_locations (institution_id, id)
);
create unique index inventory_assets_tag_uq on inventory_assets (institution_id, lower(tag));

create table inventory_asset_assignments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  asset_id uuid not null,
  person_id uuid not null,
  assigned_on date not null,
  due_on date,
  returned_on date,
  return_condition text check (return_condition in ('good','fair','damaged')),
  return_note text,
  request_key text not null,
  assigned_by uuid not null references users(id),
  returned_by uuid references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, asset_id) references inventory_assets (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  check (returned_on is null or returned_on >= assigned_on)
);
create unique index inventory_asset_open_uq on inventory_asset_assignments (institution_id, asset_id) where returned_on is null;
create index inventory_asset_person_idx on inventory_asset_assignments (institution_id, person_id);

-- ───────────────────────── Transport ─────────────────────────
create table transport_vehicles (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  plate text,
  seats int not null check (seats between 1 and 200),       -- passenger seats, driver excluded
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id)
);

create table transport_routes (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  campus_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  vehicle_id uuid,
  driver_person_id uuid,
  assistant_person_id uuid,
  note text,
  version int not null default 1,
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  foreign key (institution_id, vehicle_id) references transport_vehicles (institution_id, id),
  foreign key (institution_id, driver_person_id) references employee_profiles (institution_id, person_id),
  foreign key (institution_id, assistant_person_id) references employee_profiles (institution_id, person_id)
);
create unique index transport_routes_name_uq on transport_routes (institution_id, campus_id, lower(name)) where archived_at is null;

create table transport_stops (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  route_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  sort int not null,
  pickup_time time,                          -- on the way to school
  dropoff_time time,                         -- on the way home
  archived_at timestamptz,
  unique (institution_id, id),
  unique (institution_id, id, route_id),
  foreign key (institution_id, route_id) references transport_routes (institution_id, id)
);

create table transport_riders (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  person_id uuid not null,
  route_id uuid not null,
  stop_id uuid not null,
  directions text not null default 'both' check (directions in ('both','to_school','home')),
  start_date date not null,
  end_date date,
  end_reason text,
  created_by uuid not null references users(id),
  ended_by uuid references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  foreign key (institution_id, stop_id, route_id) references transport_stops (institution_id, id, route_id),
  check (end_date is null or end_date >= start_date)
);
-- One open-ended place per person; dated overlaps are checked by the service under a lock.
create unique index transport_riders_open_uq on transport_riders (institution_id, person_id) where end_date is null;
create index transport_riders_route_idx on transport_riders (institution_id, route_id);

-- One run of a route in one direction on one day, with the driver's boarding list.
create table transport_trips (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  route_id uuid not null,
  trip_date date not null,
  direction text not null check (direction in ('to_school','home')),
  status text not null default 'open' check (status in ('open','completed','cancelled')),
  cancel_reason text,
  version int not null default 1,
  opened_by uuid not null references users(id),
  completed_by uuid references users(id),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, route_id, trip_date, direction),
  foreign key (institution_id, route_id) references transport_routes (institution_id, id)
);

create table transport_trip_riders (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  trip_id uuid not null,
  person_id uuid not null,
  stop_id uuid not null,
  status text check (status in ('boarded','not_boarded')),  -- null = not marked yet, never "absent"
  alighted_at timestamptz,
  marked_by uuid references users(id),
  marked_at timestamptz,
  unique (institution_id, id),
  unique (institution_id, trip_id, person_id),
  foreign key (institution_id, trip_id) references transport_trips (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  foreign key (institution_id, stop_id) references transport_stops (institution_id, id),
  check (alighted_at is null or status = 'boarded')
);

-- ───────────────────────── Dormitories ─────────────────────────
create table dormitories (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  campus_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  rules_note text,                           -- the institution's own wording; TamDan applies no rule from it
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id)
);
create unique index dormitories_name_uq on dormitories (institution_id, campus_id, lower(name)) where archived_at is null;

create table dormitory_rooms (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  dormitory_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  floor text,
  beds int not null check (beds between 1 and 100),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, dormitory_id) references dormitories (institution_id, id)
);
create unique index dormitory_rooms_name_uq on dormitory_rooms (institution_id, dormitory_id, lower(name)) where archived_at is null;

create table dormitory_stays (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  room_id uuid not null,
  person_id uuid not null,
  status text not null default 'reserved' check (status in ('reserved','checked_in','checked_out','cancelled')),
  start_date date not null,                  -- planned; actual dates below
  end_date date,                             -- planned end, null = open
  checked_in_on date,
  checked_out_on date,
  moved_from_stay_id uuid,
  close_reason text,
  request_key text not null,
  version int not null default 1,
  created_by uuid not null references users(id),
  closed_by uuid references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, room_id) references dormitory_rooms (institution_id, id),
  foreign key (institution_id, person_id) references student_profiles (institution_id, person_id),
  foreign key (institution_id, moved_from_stay_id) references dormitory_stays (institution_id, id),
  check (end_date is null or end_date >= start_date),
  check (status not in ('checked_in','checked_out') or checked_in_on is not null),
  check ((status = 'checked_out') = (checked_out_on is not null)),
  check (checked_out_on is null or checked_out_on >= checked_in_on)
);
create unique index dormitory_stays_person_uq on dormitory_stays (institution_id, person_id) where status in ('reserved','checked_in');
create index dormitory_stays_room_idx on dormitory_stays (institution_id, room_id);

-- ───────────────────────── Events ─────────────────────────
create table events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  campus_id uuid,                            -- null = whole institution
  title text not null check (length(trim(title)) > 0),
  description text,
  location text,
  start_date date not null,
  start_time time,
  end_date date not null,
  end_time time,
  audience jsonb not null default '{}'::jsonb, -- { campusIds:[], sectionIds:[], roles:[] }, as announcements
  registration text not null default 'none' check (registration in ('none','open')),
  registration_closes_on date,
  capacity int check (capacity is null or capacity > 0),
  status text not null default 'draft' check (status in ('draft','published','cancelled')),
  cancel_reason text,
  version int not null default 1,
  created_by uuid not null references users(id),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  check (end_date >= start_date),
  check (end_date > start_date or end_time is null or start_time is null or end_time >= start_time)
);
create index events_date_idx on events (institution_id, start_date);

create table event_registrations (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  event_id uuid not null,
  person_id uuid not null,
  status text not null default 'registered' check (status in ('registered','waitlisted','cancelled')),
  queued_at timestamptz not null default clock_timestamp(),  -- waiting-list order
  attended boolean,                          -- null = not recorded
  attendance_marked_by uuid references users(id),
  attendance_marked_at timestamptz,
  registered_by uuid not null references users(id),
  cancelled_by uuid references users(id),
  updated_at timestamptz not null default now(),
  unique (institution_id, id),
  unique (institution_id, event_id, person_id),
  foreign key (institution_id, event_id) references events (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  check (attended is null or status = 'registered')
);
create index event_registrations_person_idx on event_registrations (institution_id, person_id);

-- ───────────────────────── Certificates ─────────────────────────
create table certificate_templates (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  title text not null check (length(trim(title)) > 0),      -- heading printed on the certificate
  body text not null check (length(trim(body)) > 0),        -- may contain {name} {number} {event} {programme} {date}
  signatory_name text,
  signatory_title text,
  language text not null default 'en' check (language in ('en','km')),
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (institution_id, id)
);
create unique index certificate_templates_name_uq on certificate_templates (institution_id, lower(name)) where archived_at is null;

-- The wording is copied at issue time, so editing a template never changes an issued certificate.
create table certificates (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  number text not null,
  verify_code text not null unique check (length(verify_code) >= 16),
  template_id uuid not null,
  person_id uuid not null,
  campus_id uuid not null,
  event_id uuid,
  recipient_name text not null,
  title text not null,
  body text not null,
  signatory_name text,
  signatory_title text,
  language text not null,
  issued_on date not null,
  issued_by uuid not null references users(id),
  request_key text not null,
  replaces_id uuid,
  revoked_on date,
  revoked_by uuid references users(id),
  revoke_reason text,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, number),
  unique (institution_id, request_key, person_id),
  foreign key (institution_id, template_id) references certificate_templates (institution_id, id),
  foreign key (institution_id, person_id) references people (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  foreign key (institution_id, event_id) references events (institution_id, id),
  foreign key (institution_id, replaces_id) references certificates (institution_id, id),
  check ((revoked_on is null) = (revoke_reason is null))
);
create index certificates_person_idx on certificates (institution_id, person_id);
-- One valid certificate per person, template and event.
create unique index certificates_event_uq on certificates (institution_id, event_id, template_id, person_id) where event_id is not null and revoked_on is null;

-- ───────────────────────── Help requests ─────────────────────────
create table help_topics (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  description text,
  -- A confidential topic is read only by the requester and the people named in help_topic_agents.
  confidential boolean not null default false,
  sort int not null default 0,
  archived_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (institution_id, id)
);
create unique index help_topics_name_uq on help_topics (institution_id, lower(name)) where archived_at is null;

create table help_topic_agents (
  institution_id uuid not null references institutions(id) on delete cascade,
  topic_id uuid not null,
  person_id uuid not null,
  added_by uuid not null references users(id),
  added_at timestamptz not null default now(),
  primary key (institution_id, topic_id, person_id),
  foreign key (institution_id, topic_id) references help_topics (institution_id, id),
  foreign key (institution_id, person_id) references employee_profiles (institution_id, person_id)
);

create table help_requests (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  number text not null,
  topic_id uuid not null,
  campus_id uuid not null,
  requester_user_id uuid not null references users(id),
  requester_person_id uuid not null,
  about_person_id uuid,                      -- a guardian may ask about a linked learner
  subject text not null check (length(trim(subject)) > 0),
  status text not null default 'open' check (status in ('open','in_progress','waiting','resolved')),
  urgent boolean not null default false,
  assigned_person_id uuid,
  version int not null default 1,
  request_key text not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  unique (institution_id, id),
  unique (institution_id, number),
  unique (institution_id, request_key),
  foreign key (institution_id, topic_id) references help_topics (institution_id, id),
  foreign key (institution_id, campus_id) references campuses (institution_id, id),
  foreign key (institution_id, requester_person_id) references people (institution_id, id),
  foreign key (institution_id, about_person_id) references people (institution_id, id),
  foreign key (institution_id, assigned_person_id) references employee_profiles (institution_id, person_id)
);
create index help_requests_status_idx on help_requests (institution_id, status, updated_at desc);
create index help_requests_requester_idx on help_requests (institution_id, requester_user_id);

create table help_messages (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  request_id uuid not null,
  author_user_id uuid not null references users(id),
  from_staff boolean not null,
  internal boolean not null default false,   -- staff note, never shown to the requester
  body text not null check (length(trim(body)) > 0),
  request_key text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, request_key),
  foreign key (institution_id, request_id) references help_requests (institution_id, id),
  check (not internal or from_staff)
);
create index help_messages_request_idx on help_messages (institution_id, request_id, created_at);

create table help_request_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  request_id uuid not null,
  kind text not null check (kind in ('created','status','assigned','topic','urgent')),
  old_value text,
  new_value text,
  by_user_id uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  foreign key (institution_id, request_id) references help_requests (institution_id, id)
);

-- ───────────────────────── Email and opt-in messaging ─────────────────────────
-- Choices belong to one account in one institution. Email can be turned off; phone messages stay
-- off until the person turns them on and confirms the number themselves.
create table contact_preferences (
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  email_enabled boolean not null default true,
  message_enabled boolean not null default false,
  message_address text check (message_address is null or message_address ~ '^\+[1-9][0-9]{7,14}$'),
  message_verified_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (institution_id, user_id),
  check (not message_enabled or (message_address is not null and message_verified_at is not null))
);

create table contact_verifications (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  address text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  failed_attempts int not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id)
);
create index contact_verifications_user_idx on contact_verifications (institution_id, user_id, created_at desc);

create table contact_consent_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  channel text not null check (channel in ('email','message')),
  action text not null check (action in ('opted_in','opted_out')),
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id)
);

-- One thing to say. request_key makes "send" safe to repeat.
create table message_batches (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  kind text not null check (kind in ('broadcast','notice')),
  subject text,                              -- broadcast wording as typed
  body text,
  template_key text,                         -- notice wording, rendered per recipient language
  params jsonb not null default '{}'::jsonb,
  link_path text check (link_path is null or link_path like '/%'),
  audience jsonb not null default '{}'::jsonb,
  channels text[] not null check (cardinality(channels) > 0 and channels <@ array['email','message']),
  request_key text not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp(),
  cancelled_by uuid references users(id),
  cancelled_at timestamptz,
  unique (institution_id, id),
  unique (institution_id, request_key),
  check ((kind = 'broadcast' and subject is not null and body is not null and template_key is null)
      or (kind = 'notice' and template_key is not null))
);

-- One person on one channel. The row id is the idempotency key given to the provider, so every retry
-- of this delivery is recognised as the same message.
create table message_deliveries (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  batch_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  channel text not null check (channel in ('email','message')),
  address text,                              -- null when skipped before an address was known
  locale text not null default 'en',
  -- uncertain: the provider may or may not have accepted it and can't tell; a person decides.
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','uncertain','skipped','cancelled')),
  reason text,                               -- code of the last failure or of the skip
  attempts int not null default 0,
  next_attempt_at timestamptz default now(),
  lease_until timestamptz,
  provider text,
  provider_ref text,
  sent_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  unique (institution_id, batch_id, user_id, channel),
  foreign key (institution_id, batch_id) references message_batches (institution_id, id),
  check (status <> 'sent' or sent_at is not null),
  check (status in ('skipped','cancelled') or address is not null)
);
-- Two accounts sharing an address get one message, not two.
create unique index message_deliveries_address_uq on message_deliveries (institution_id, batch_id, channel, lower(address)) where status <> 'skipped';
create index message_deliveries_due_idx on message_deliveries (next_attempt_at) where status = 'queued';
create index message_deliveries_lease_idx on message_deliveries (lease_until) where status = 'sending';

create table message_attempts (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  delivery_id uuid not null,
  attempt_no int not null,
  outcome text not null check (outcome in ('accepted','temporary','permanent','unknown')),
  reason text,
  provider text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id),
  foreign key (institution_id, delivery_id) references message_deliveries (institution_id, id)
);
create index message_attempts_delivery_idx on message_attempts (institution_id, delivery_id);

-- The local test inbox plays the provider: a repeated idempotency key is not delivered again.
alter table dev_outbox add column channel text not null default 'email' check (channel in ('email','message'));
alter table dev_outbox add column idempotency_key text unique;

-- ───────────────────────── Module defaults for existing institutions ─────────────────────────
update institutions set modules = modules
  || '{"library": false, "inventory": false, "transport": false, "dormitories": false, "events": false, "certificates": false, "help": false, "messaging": false}'::jsonb;

-- ───────────────────────── Row-level security and privileges ─────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'library_settings','library_titles','library_copies','library_loans','library_loan_events','library_holds',
    'inventory_locations','inventory_items','inventory_movements','inventory_assets','inventory_asset_assignments',
    'transport_vehicles','transport_routes','transport_stops','transport_riders','transport_trips','transport_trip_riders',
    'dormitories','dormitory_rooms','dormitory_stays','events','event_registrations','certificate_templates','certificates',
    'help_topics','help_topic_agents','help_requests','help_messages','help_request_events',
    'contact_preferences','contact_verifications','contact_consent_events',
    'message_batches','message_deliveries','message_attempts'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format(
      'create policy tenant_isolation on %I for all to tamdan_app using (institution_id = app_institution_id()) with check (institution_id = app_institution_id())', t);
    execute format('revoke all on %I from tamdan_app', t);
    execute format('grant select, insert on %I to tamdan_app', t);
  end loop;

  -- Editable working records. Nothing here is deleted; it is archived, ended or cancelled.
  foreach t in array array[
    'library_settings','library_titles','library_copies','library_holds','inventory_locations','inventory_items',
    'inventory_assets','transport_vehicles','transport_routes','transport_stops','transport_trips','transport_trip_riders',
    'dormitories','dormitory_rooms','events','event_registrations','certificate_templates','help_topics','contact_preferences'
  ] loop
    execute format('grant update on %I to tamdan_app', t);
  end loop;
end $$;

grant delete on help_topic_agents to tamdan_app;
-- Records that change state. Only the named columns can change.
grant update (due_on, renewals, closed_on, outcome, closed_by) on library_loans to tamdan_app;
grant update (returned_on, return_condition, return_note, returned_by) on inventory_asset_assignments to tamdan_app;
grant update (end_date, end_reason, ended_by) on transport_riders to tamdan_app;
grant update (status, end_date, checked_in_on, checked_out_on, close_reason, closed_by, version) on dormitory_stays to tamdan_app;
grant update (revoked_on, revoked_by, revoke_reason) on certificates to tamdan_app;
grant update (topic_id, status, urgent, assigned_person_id, version, updated_at, resolved_at) on help_requests to tamdan_app;
grant update (failed_attempts, used_at) on contact_verifications to tamdan_app;
grant update (cancelled_by, cancelled_at) on message_batches to tamdan_app;
grant update (address, status, reason, next_attempt_at, sent_at, updated_at) on message_deliveries to tamdan_app;
-- Append-only for the workspace role: library_loan_events, inventory_movements, help_messages,
-- help_request_events, contact_consent_events, message_attempts.
