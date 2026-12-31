-- A person's data can be erased when they have left (src/server/services/personal-data.ts). The row stays,
-- without a name, because classes, attendance totals and issued invoices point to it.
alter table people add column erased_at timestamptz;

-- An erased record never becomes a person again, whichever screen or import tries it.
create function refuse_erased() returns trigger language plpgsql as $$
declare gone boolean;
begin
  if tg_table_name = 'people' then
    gone := old.erased_at is not null;
  else
    execute format('select exists (select 1 from people where id = ($1).%I and erased_at is not null)', tg_argv[0]) into gone using new;
  end if;
  if gone then raise exception 'this record was erased' using errcode = 'TD005'; end if;
  return new;
end $$;
create trigger refuse_erased before update on people for each row execute function refuse_erased();
create trigger refuse_erased before insert or update on student_profiles for each row execute function refuse_erased('person_id');
create trigger refuse_erased before insert or update on employee_profiles for each row execute function refuse_erased('person_id');
create trigger refuse_erased before insert on enrollments for each row execute function refuse_erased('person_id');
create trigger refuse_erased before insert on memberships for each row execute function refuse_erased('person_id');
create trigger refuse_erased before insert on invitations for each row execute function refuse_erased('person_id');
create trigger refuse_erased_guardian before insert on guardian_links for each row execute function refuse_erased('guardian_person_id');
create trigger refuse_erased_student before insert on guardian_links for each row execute function refuse_erased('student_person_id');
