-- Telegram as a third way to reach people (src/server/services/telegram.ts). A person connects their own
-- chat with a one-time link. Without that there is no address, and staff can't set one.

-- The number Telegram gives a private chat with the bot. Not a phone number, and not a user name.
alter table contact_preferences add column telegram_chat_id text check (telegram_chat_id ~ '^[1-9][0-9]{0,19}$');
alter table contact_preferences add column telegram_linked_at timestamptz;
alter table contact_preferences add constraint contact_preferences_telegram_check check ((telegram_chat_id is null) = (telegram_linked_at is null));
-- Blocking the bot or writing /stop turns it off everywhere at once.
create index contact_preferences_telegram_idx on contact_preferences (telegram_chat_id) where telegram_chat_id is not null;

create table telegram_links (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique (institution_id, id)
);
create index telegram_links_user_idx on telegram_links (institution_id, user_id, created_at desc);
alter table telegram_links enable row level security;
create policy tenant_isolation on telegram_links for all to tamdan_app
  using (institution_id = app_institution_id()) with check (institution_id = app_institution_id());
revoke all on telegram_links from tamdan_app;
grant select, insert on telegram_links to tamdan_app;
grant update (used_at) on telegram_links to tamdan_app;

alter table contact_consent_events drop constraint contact_consent_events_channel_check;
alter table contact_consent_events add constraint contact_consent_events_channel_check check (channel in ('email','message','telegram'));
alter table message_batches drop constraint message_batches_channels_check;
alter table message_batches add constraint message_batches_channels_check check (cardinality(channels) > 0 and channels <@ array['email','message','telegram']);
alter table message_deliveries drop constraint message_deliveries_channel_check;
alter table message_deliveries add constraint message_deliveries_channel_check check (channel in ('email','message','telegram'));
alter table dev_outbox drop constraint dev_outbox_channel_check;
alter table dev_outbox add constraint dev_outbox_channel_check check (channel in ('email','message','telegram'));

-- Set right before a message goes to a service that can't recognise a repeat. If the server stops, a
-- message without it was surely not sent and can be picked up again; one with it becomes "uncertain".
alter table message_deliveries add column started_at timestamptz;
