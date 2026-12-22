"use client";
// Payroll forms that need state. Request keys come from the server once per opened form and are
// renewed after a success, so a retry repeats the same request and a second entry is a new one.
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { addLineItemAction, assignComponentAction, createComponentAction, createRunAction } from "./actions";

/** A UUID that also works on a plain-http local network address, where randomUUID is missing. */
function newKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function NewRunForm({ slug, requestKey, from, to, currency }: { slug: string; requestKey: string; from: string; to: string; currency: string }) {
  const t = useT();
  const [key] = useState(requestKey);
  return (
    <ActionForm action={createRunAction} redirectTo={(d) => `/w/${slug}/payroll/${(d as { id: string }).id}`} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestKey" value={key} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="name" label={t("workforce.payroll.runName")} required maxLength={120} defaultValue={from.slice(0, 7)} />
        <TextField name="currency" label={t("workforce.currency")} hint={t("workforce.payroll.currencyHint")} required maxLength={3} autoCapitalize="characters" defaultValue={currency} />
        <TextField name="periodStart" type="date" label={t("workforce.payroll.periodStart")} required defaultValue={from} />
        <TextField name="periodEnd" type="date" label={t("workforce.payroll.periodEnd")} hint={t("workforce.payroll.periodHint")} required defaultValue={to} />
        <TextField name="payDate" type="date" label={t("workforce.payroll.payDate")} hint={t("workforce.payroll.payDateHint")} />
      </div>
      <SubmitButton>{t("workforce.payroll.generate")}</SubmitButton>
    </ActionForm>
  );
}

export function ComponentForm({ slug, requestKey, currency }: { slug: string; requestKey: string; currency: string }) {
  const t = useT();
  const [key, setKey] = useState(requestKey);
  const [method, setMethod] = useState("fixed");
  return (
    <ActionForm action={createComponentAction} resetOnSuccess successMessage={t("workforce.payroll.componentSaved")} onSuccess={() => setKey(newKey())} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestKey" value={key} />
      <TextField name="name" label={t("common.name")} required maxLength={80} autoComplete="off" />
      <SelectField
        name="kind"
        label={t("workforce.payroll.kind")}
        required
        options={[
          { value: "earning", label: t("workforce.payroll.earning") },
          { value: "deduction", label: t("workforce.payroll.deduction") },
        ]}
      />
      <SelectField
        name="method"
        label={t("workforce.payroll.method")}
        required
        value={method}
        onChange={(e) => setMethod(e.target.value)}
        options={[
          { value: "fixed", label: t("workforce.payroll.fixed") },
          { value: "percent", label: t("workforce.payroll.percent") },
        ]}
      />
      {method === "fixed" ? (
        <div className="grid grid-cols-2 gap-3">
          <TextField name="amount" label={t("workforce.amount")} required inputMode="decimal" autoComplete="off" />
          <TextField name="currency" label={t("workforce.currency")} required maxLength={3} autoCapitalize="characters" defaultValue={currency} />
        </div>
      ) : (
        <TextField name="percent" label={t("workforce.payroll.percentValue")} hint={t("workforce.payroll.percentHint")} required inputMode="decimal" autoComplete="off" />
      )}
      <SubmitButton>{t("workforce.payroll.addComponent")}</SubmitButton>
    </ActionForm>
  );
}

export function AssignForm({
  slug,
  requestKey,
  today,
  components,
  employees,
}: {
  slug: string;
  requestKey: string;
  today: string;
  components: { id: string; label: string; method: "fixed" | "percent"; currency: string | null }[];
  employees: { id: string; label: string }[];
}) {
  const t = useT();
  const [key, setKey] = useState(requestKey);
  const [componentId, setComponentId] = useState("");
  const c = components.find((x) => x.id === componentId);
  return (
    <ActionForm
      action={assignComponentAction}
      resetOnSuccess
      successMessage={t("workforce.payroll.assigned")}
      onSuccess={() => {
        setKey(newKey());
        setComponentId("");
      }}
      className="space-y-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestKey" value={key} />
      <SelectField
        name="componentId"
        label={t("workforce.payroll.component")}
        required
        placeholder="—"
        value={componentId}
        onChange={(e) => setComponentId(e.target.value)}
        options={components.map((x) => ({ value: x.id, label: x.label }))}
      />
      <SelectField name="personId" label={t("workforce.contracts.field.employee")} required placeholder="—" options={employees.map((e) => ({ value: e.id, label: e.label }))} />
      {c?.method === "fixed" && (
        <TextField name="amount" label={t("workforce.payroll.ownAmount", { currency: c.currency })} hint={t("workforce.payroll.overrideHint")} inputMode="decimal" autoComplete="off" />
      )}
      {c?.method === "percent" && <TextField name="percent" label={t("workforce.payroll.ownPercent")} hint={t("workforce.payroll.overrideHint")} inputMode="decimal" autoComplete="off" />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField name="startDate" type="date" label={t("workforce.payroll.firstDay")} required defaultValue={today} />
        <TextField name="endDate" type="date" label={t("workforce.payroll.lastDay")} />
      </div>
      <SubmitButton>{t("workforce.payroll.assign")}</SubmitButton>
    </ActionForm>
  );
}

export function AddItemForm({ slug, runId, lineId, rev, requestKey, currency }: { slug: string; runId: string; lineId: string; rev: string; requestKey: string; currency: string }) {
  const t = useT();
  const [key, setKey] = useState(requestKey);
  return (
    <ActionForm action={addLineItemAction} resetOnSuccess successMessage={t("common.saved")} onSuccess={() => setKey(newKey())} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="runId" value={runId} />
      <input type="hidden" name="lineId" value={lineId} />
      <input type="hidden" name="rev" value={rev} />
      <input type="hidden" name="requestKey" value={key} />
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          name="kind"
          label={t("workforce.payroll.kind")}
          required
          options={[
            { value: "earning", label: t("workforce.payroll.earning") },
            { value: "deduction", label: t("workforce.payroll.deduction") },
          ]}
        />
        <TextField name="name" label={t("common.name")} required maxLength={80} autoComplete="off" />
        <TextField name="amount" label={t("workforce.amountIn", { currency })} required inputMode="decimal" autoComplete="off" />
      </div>
      <TextField name="reason" label={t("people.common.reason")} required maxLength={300} autoComplete="off" />
      <SubmitButton variant="secondary">{t("workforce.payroll.addItem")}</SubmitButton>
    </ActionForm>
  );
}
