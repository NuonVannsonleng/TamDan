-- A bus place cancelled before its first day holds no seat on any date and stays as history.
alter table transport_riders add column voided_at timestamptz;
alter table transport_riders add constraint transport_riders_voided_ck check (voided_at is null or end_date is not null);
grant update (voided_at) on transport_riders to tamdan_app;

-- An issued certificate keeps the institution's name as it was on the day of issue.
alter table certificates add column institution_name text;
update certificates c set institution_name = i.name from institutions i where i.id = c.institution_id;
alter table certificates alter column institution_name set not null;
