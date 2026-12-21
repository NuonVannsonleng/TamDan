-- employee_campuses and employee_hr_records lacked a direct institution foreign key, so deleting
-- an institution failed on their composite keys. Add the same cascading key every tenant table has.
alter table employee_campuses
  add constraint employee_campuses_institution_fk
  foreign key (institution_id) references institutions(id) on delete cascade;
alter table employee_hr_records
  add constraint employee_hr_records_institution_fk
  foreign key (institution_id) references institutions(id) on delete cascade;
