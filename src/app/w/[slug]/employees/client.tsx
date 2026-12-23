"use client";
import { useId, useState, useTransition } from "react";
import { Loader2, Plus } from "lucide-react";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { buttonClass, cx } from "@/components/ui";
import { createDepartmentAction, createEmployeeAction, updateEmployeeAction } from "./actions";

export interface EmployeeFormValues {
  personId?: string;
  employeeNumber: string;
  displayName: string;
  localName: string | null;
  latinName: string | null;
  email: string | null;
  phone: string | null;
  jobTitle: string;
  isEducator: boolean;
  departmentId: string | null;
  employmentType: string;
  startDate: string | null;
  supervisorPersonId: string | null;
  campusIds: string[];
}

export function EmployeeForm({
  slug,
  campuses,
  departments: initialDepartments,
  supervisors,
  jobTitles,
  employmentTypes,
  canCreateDepartment,
  initial,
  today,
}: {
  slug: string;
  campuses: { id: string; name: string; is_default: boolean }[];
  departments: { id: string; name: string }[];
  supervisors: { id: string; name: string }[];
  jobTitles: string[];
  employmentTypes: readonly string[];
  canCreateDepartment: boolean;
  initial?: EmployeeFormValues;
  today: string;
}) {
  const t = useT();
  const uid = useId();
  const editing = !!initial?.personId;
  const [departments, setDepartments] = useState(initialDepartments);
  const [departmentId, setDepartmentId] = useState(initial?.departmentId ?? "");
  const defaultCampuses = initial?.campusIds ?? campuses.filter((c) => c.is_default).map((c) => c.id);
  return (
    <ActionForm
      action={editing ? updateEmployeeAction : createEmployeeAction}
      redirectTo={(d) => `/w/${slug}/employees/${(d as { personId: string }).personId}`}
      className="space-y-6"
    >
      <input type="hidden" name="slug" value={slug} />
      {editing && <input type="hidden" name="personId" value={initial!.personId} />}
      <fieldset className="space-y-4">
        <legend className="mb-2 text-base font-semibold text-ink">{t("people.employees.form.identity")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="employeeNumber" label={t("people.field.employeeNumber")} hint={t("people.employees.form.employeeNumberHint")} required defaultValue={initial?.employeeNumber} autoComplete="off" />
          <TextField name="displayName" label={t("people.field.displayName")} hint={t("people.students.form.displayNameHint")} required defaultValue={initial?.displayName} autoComplete="off" />
          <TextField name="localName" label={t("people.field.localName")} defaultValue={initial?.localName ?? ""} lang="km" autoComplete="off" />
          <TextField name="latinName" label={t("people.field.latinName")} defaultValue={initial?.latinName ?? ""} autoComplete="off" />
          <TextField name="email" type="email" label={t("people.field.email")} hint={t("people.employees.form.emailHint")} defaultValue={initial?.email ?? ""} autoComplete="off" />
          <TextField name="phone" type="tel" label={t("people.field.phone")} defaultValue={initial?.phone ?? ""} autoComplete="off" />
        </div>
      </fieldset>
      <fieldset className="space-y-4">
        <legend className="mb-2 text-base font-semibold text-ink">{t("people.employees.form.job")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <TextField
              name="jobTitle"
              label={t("people.field.jobTitle")}
              hint={t("people.employees.form.jobTitleHint")}
              required
              defaultValue={initial?.jobTitle}
              list={`${uid}-titles`}
              autoComplete="off"
            />
            <datalist id={`${uid}-titles`}>
              {jobTitles.map((j) => (
                <option key={j} value={j} />
              ))}
            </datalist>
          </div>
          <SelectField
            name="employmentType"
            label={t("people.field.employmentType")}
            required
            defaultValue={initial?.employmentType ?? "full_time"}
            options={employmentTypes.map((e) => ({ value: e, label: t(`people.employmentType.${e}`) }))}
          />
          <div className="space-y-2">
            <SelectField
              name="departmentId"
              label={t("people.field.department")}
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              placeholder={t("common.none")}
              options={departments.map((d) => ({ value: d.id, label: d.name }))}
            />
            {canCreateDepartment && (
              <NewDepartment
                slug={slug}
                onCreated={(d) => {
                  setDepartments((ds) => [...ds, d].sort((a, b) => a.name.localeCompare(b.name)));
                  setDepartmentId(d.id);
                }}
              />
            )}
          </div>
          <TextField name="startDate" type="date" label={t("people.field.startDate")} defaultValue={initial?.startDate ?? today} />
          <SelectField
            name="supervisorPersonId"
            label={t("people.field.supervisor")}
            defaultValue={initial?.supervisorPersonId ?? ""}
            placeholder={t("common.none")}
            options={supervisors.filter((s) => s.id !== initial?.personId).map((s) => ({ value: s.id, label: s.name }))}
          />
        </div>
        <CheckboxField name="isEducator" label={t("people.field.isEducator")} hint={t("people.employees.form.isEducatorHint")} defaultChecked={initial?.isEducator ?? false} />
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-base font-semibold text-ink">{t("people.field.campuses")}</legend>
        <p className="text-sm text-ink-muted">{t("people.employees.form.campusesHint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {campuses.map((c) => (
            <CheckboxField key={c.id} name="campusIds" value={c.id} label={c.name} defaultChecked={defaultCampuses.includes(c.id)} />
          ))}
        </div>
        <CampusError />
      </fieldset>
      {!editing && <p className="rounded-lg bg-info-50 px-4 py-3 text-sm text-navy-900">{t("people.employees.noAccessNote")}</p>}
      <SubmitButton>{editing ? t("common.save") : t("people.employees.add")}</SubmitButton>
    </ActionForm>
  );
}

function CampusError() {
  const { fields } = useFormState();
  const t = useT();
  const err = Object.entries(fields).find(([k]) => k.startsWith("campusIds"))?.[1];
  return err ? <p className="text-sm text-danger">{t("people.field.campuses")}: {err}</p> : null;
}

/** Create a department inline without leaving the form (no nested form element). */
function NewDepartment({ slug, onCreated }: { slug: string; onCreated: (d: { id: string; name: string }) => void }) {
  const t = useT();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open)
    return (
      <button type="button" className={cx(buttonClass("ghost", "sm"), "text-brand-700")} onClick={() => setOpen(true)}>
        <Plus aria-hidden className="h-4 w-4" />
        {t("people.employees.form.newDepartment")}
      </button>
    );
  const create = () =>
    start(async () => {
      setError(null);
      const fd = new FormData();
      fd.set("slug", slug);
      fd.set("name", name);
      try {
        const res = await createDepartmentAction(fd);
        if (!res.ok) {
          setError(res.error.fields?.name ?? res.error.message);
          return;
        }
        onCreated({ id: (res.data as { id: string }).id, name: name.trim() });
        setName("");
        setOpen(false);
      } catch {
        setError(t("common.connectionLost"));
      }
    });
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <label htmlFor={`${uid}-dept`} className="mb-1 block text-sm font-medium">
        {t("people.employees.form.departmentName")}
      </label>
      <div className="flex gap-2">
        <input
          id={`${uid}-dept`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              create();
            }
          }}
          aria-invalid={!!error}
          aria-describedby={error ? `${uid}-dept-err` : undefined}
          className="block min-h-11 w-full rounded-lg border border-line bg-white px-3 text-base sm:text-sm"
        />
        <button type="button" className={buttonClass("secondary", "md")} onClick={create} disabled={pending || !name.trim()}>
          {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
          {t("common.add")}
        </button>
        <button type="button" className={buttonClass("ghost", "md")} onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </button>
      </div>
      {error && (
        <p id={`${uid}-dept-err`} className="mt-1 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
