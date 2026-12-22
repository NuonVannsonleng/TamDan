-- Exporting an approved payroll run stores when it was last exported. That mark is not a change to
-- the record, so it stays possible when the workspace is read-only or payroll isn't in the plan.
-- plan_guard(module, column): an update that changes only this column passes.
create or replace function plan_guard() returns trigger language plpgsql as $$
declare allowed text := coalesce(current_setting('app.plan_modules', true), '');
begin
  if tg_nargs > 1 and tg_op = 'UPDATE' then
    if (to_jsonb(new) - tg_argv[1]) is not distinct from (to_jsonb(old) - tg_argv[1]) then return new; end if;
  end if;
  if current_setting('app.plan_read_only', true) = '1' then
    raise exception 'workspace is read-only' using errcode = 'TD001';
  end if;
  if tg_argv[0] <> 'core' and left(allowed, 1) = '=' and not (tg_argv[0] = any (string_to_array(substr(allowed, 2), ','))) then
    raise exception 'module % is not in the plan', tg_argv[0] using errcode = 'TD002';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger plan_guard on payroll_runs;
create trigger plan_guard before insert or update or delete on payroll_runs for each row execute function plan_guard('payroll', 'last_exported_at');
