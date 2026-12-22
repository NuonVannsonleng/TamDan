"use client";
// One form for a new contract, a draft being edited, and an amendment. The request key is made once
// per opened form, so a double tap or a retry never creates two drafts.
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextareaField, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { amendContractAction, createContractAction, updateContractAction } from "./actions";

export interface ContractDefaults {
  reference: string;
  jobTitle: string;
  employmentType: string;
  startDate: string;
  endDate: string;
  hoursPerWeek: string;
  payBasis: string;
  payAmount: string;
  currency: string;
  terms: string;
}
export interface EmployeeOption {
  personId: string;
  label: string;
  jobTitle: string;
  employmentType: string;
  startDate: string;
}

const EMPLOYMENT = ["full_time", "part_time", "contract", "volunteer", "other"];
const BASES = ["monthly", "daily", "hourly", "none"];

export function ContractForm({
  slug,
  mode,
  id,
  version,
  requestKey,
  employees,
  personId,
  defaults,
}: {
  slug: string;
  mode: "create" | "edit" | "amend";
  id?: string;
  version?: number;
  requestKey?: string;
  employees?: EmployeeOption[];
  personId?: string;
  defaults: ContractDefaults;
}) {
  const t = useT();
  const [key] = useState(requestKey);
  const [person, setPerson] = useState(personId ?? "");
  const [basis, setBasis] = useState(defaults.payBasis);
  const picked = employees?.find((e) => e.personId === person);
  const action = mode === "create" ? createContractAction : mode === "edit" ? updateContractAction : amendContractAction;
  const base = `/w/${slug}/contracts`;
  return (
    <ActionForm action={action} redirectTo={(d) => `${base}/${(d as { id: string }).id}`} className="space-y-5">
      <input type="hidden" name="slug" value={slug} />
      {id && <input type="hidden" name="id" value={id} />}
      {version && <input type="hidden" name="version" value={version} />}
      {key && <input type="hidden" name="requestKey" value={key} />}
      {employees && (
        <SelectField
          name="personId"
          label={t("workforce.contracts.field.employee")}
          required
          placeholder={t("workforce.contracts.chooseEmployee")}
          options={employees.map((e) => ({ value: e.personId, label: e.label }))}
          value={person}
          onChange={(e) => setPerson(e.target.value)}
        />
      )}
      {/* Remount with the chosen person's job details as starting values. */}
      <div key={picked?.personId ?? "none"} className="grid gap-4 sm:grid-cols-2">
        <TextField name="reference" label={t("workforce.contracts.field.reference")} hint={t("workforce.contracts.referenceHint")} required maxLength={60} defaultValue={defaults.reference} autoComplete="off" />
        <TextField name="jobTitle" label={t("people.field.jobTitle")} required maxLength={80} defaultValue={picked?.jobTitle ?? defaults.jobTitle} />
        <SelectField
          name="employmentType"
          label={t("people.field.employmentType")}
          required
          options={EMPLOYMENT.map((v) => ({ value: v, label: t(`people.employmentType.${v}`) }))}
          defaultValue={picked?.employmentType ?? defaults.employmentType}
        />
        <TextField name="hoursPerWeek" label={t("workforce.contracts.field.hours")} inputMode="decimal" defaultValue={defaults.hoursPerWeek} />
        <TextField
          name="startDate"
          type="date"
          label={t("people.field.startDate")}
          hint={mode === "amend" ? t("workforce.contracts.amendStartHint") : undefined}
          required
          defaultValue={picked?.startDate ?? defaults.startDate}
        />
        <TextField name="endDate" type="date" label={t("people.field.endDate")} hint={t("workforce.contracts.endHint")} defaultValue={defaults.endDate} />
      </div>
      <fieldset className="grid gap-4 rounded-lg border border-line p-4 sm:grid-cols-3">
        <legend className="px-1 text-sm font-semibold">{t("workforce.contracts.field.pay")}</legend>
        <SelectField
          name="payBasis"
          label={t("workforce.contracts.field.basis")}
          required
          options={BASES.map((v) => ({ value: v, label: t(`workforce.contracts.basis.${v}`) }))}
          value={basis}
          onChange={(e) => setBasis(e.target.value)}
        />
        {basis !== "none" && (
          <TextField name="payAmount" label={t("workforce.contracts.field.amount")} hint={t("workforce.amountHint")} required inputMode="decimal" autoComplete="off" defaultValue={defaults.payAmount} />
        )}
        <TextField name="currency" label={t("workforce.currency")} required maxLength={3} defaultValue={defaults.currency} autoCapitalize="characters" />
      </fieldset>
      <TextareaField name="terms" label={t("workforce.contracts.field.terms")} hint={t("workforce.contracts.termsHint")} maxLength={10000} rows={6} defaultValue={defaults.terms} />
      <SubmitButton>{t(mode === "edit" ? "common.save" : "workforce.contracts.saveDraft")}</SubmitButton>
    </ActionForm>
  );
}
