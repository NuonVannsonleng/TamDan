"use client";
import { useId, useState, useTransition } from "react";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField, inputClass, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { Button } from "@/components/ui";
import type { BillingStudent } from "@/server/services/fees";
import { LearnerLine } from "../invoices/ui";
import { awardAction, endAwardAction, saveScholarshipAction, searchLearnersAction } from "./actions";

export function ScholarshipForm({
  slug,
  scholarshipId,
  initial,
}: {
  slug: string;
  scholarshipId?: string;
  initial: { name: string; kind: "percent" | "fixed"; percent: string; amount: string; currency: string };
}) {
  const t = useT();
  const [kind, setKind] = useState<string>(initial.kind);
  return (
    <ActionForm action={saveScholarshipAction} className="space-y-4" successMessage={t("common.saved")} resetOnSuccess={!scholarshipId} onSuccess={() => !scholarshipId && setKind(initial.kind)}>
      <input type="hidden" name="slug" value={slug} />
      {scholarshipId && <input type="hidden" name="scholarshipId" value={scholarshipId} />}
      <TextField name="name" label={t("fees.scholarship.name")} required maxLength={120} defaultValue={initial.name} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="kind"
          label={t("fees.scholarship.kind")}
          required
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          options={[
            { value: "percent", label: t("fees.scholarship.percent") },
            { value: "fixed", label: t("fees.scholarship.fixed") },
          ]}
        />
        {kind === "percent" ? (
          <TextField key="percent" name="percent" label={t("fees.scholarship.percentValue")} hint={t("fees.scholarship.percentHint")} required inputMode="decimal" maxLength={7} defaultValue={initial.percent} />
        ) : (
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <TextField key="amount" name="amount" label={t("fees.items.amount")} required inputMode="decimal" autoComplete="off" maxLength={24} defaultValue={initial.amount} />
            <TextField name="currency" label={t("fees.currency")} required maxLength={3} autoCapitalize="characters" defaultValue={initial.currency} />
          </div>
        )}
      </div>
      {scholarshipId && <p className="text-sm text-ink-muted">{t("fees.scholarship.changeHint")}</p>}
      <SubmitButton>{scholarshipId ? t("common.save") : t("fees.scholarship.create")}</SubmitButton>
    </ActionForm>
  );
}

/** Finds a learner by name or number and keeps the choice in a hidden field. */
function LearnerPicker({ slug }: { slug: string }) {
  const t = useT();
  const id = useId();
  const { fields } = useFormState();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<BillingStudent[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<BillingStudent | null>(null);
  const [pending, start] = useTransition();
  const search = () =>
    start(async () => {
      if (!q.trim()) return;
      setProblem(null);
      try {
        const r = await searchLearnersAction(slug, q);
        if (r.ok) setRows(r.data);
        else setProblem(r.error.message);
      } catch {
        setProblem(t("fees.searchFailed"));
      }
    });
  if (picked)
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-line p-3">
        <input type="hidden" name="personId" value={picked.person_id} />
        <LearnerLine student={picked} />
        <Button variant="secondary" className="shrink-0" onClick={() => setPicked(null)}>
          {t("fees.scholarship.changeLearner")}
        </Button>
      </div>
    );
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {t("fees.searchLearner")}{" "}
        <span className="text-danger" aria-hidden>
          *
        </span>
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="search"
          value={q}
          maxLength={100}
          className={inputClass}
          aria-invalid={!!fields.personId}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault(); // search instead of submitting the award
            search();
          }}
        />
        <Button variant="secondary" disabled={pending} onClick={search}>
          {t("common.search")}
        </Button>
      </div>
      {fields.personId && <p className="mt-1 text-sm text-danger">{t("fees.scholarship.chooseLearner")}</p>}
      <div aria-live="polite">
        {problem && <p className="mt-1 text-sm text-danger">{problem}</p>}
        {rows &&
          (rows.length === 0 ? (
            <p className="mt-1 text-sm text-ink-muted">{t("fees.noLearnerFound")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {rows.map((s) => (
                <li key={s.person_id}>
                  <button type="button" className="block min-h-11 w-full px-3 py-2 text-left hover:bg-surface-2" onClick={() => setPicked(s)}>
                    <LearnerLine student={s} />
                  </button>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </div>
  );
}

export function AwardForm({ slug, today, scholarships, personId }: { slug: string; today: string; scholarships: { value: string; label: string }[]; personId?: string }) {
  const t = useT();
  const [round, setRound] = useState(0);
  return (
    <ActionForm action={awardAction} className="space-y-4" successMessage={t("fees.scholarship.awarded")} resetOnSuccess onSuccess={() => setRound((r) => r + 1)}>
      <input type="hidden" name="slug" value={slug} />
      {personId ? <input type="hidden" name="personId" value={personId} /> : <LearnerPicker key={round} slug={slug} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField name="scholarshipId" label={t("fees.scholarship.one")} required placeholder={t("fees.bill.choose")} options={scholarships} />
        <TextField name="startDate" type="date" label={t("fees.scholarship.startDate")} hint={t("fees.scholarship.startHint")} required defaultValue={today} />
      </div>
      <TextareaField name="reason" label={t("fees.reason")} hint={t("fees.staffReasonHint")} required maxLength={500} rows={2} />
      <SubmitButton>{t("fees.scholarship.award")}</SubmitButton>
    </ActionForm>
  );
}

export function EndAwardForm({ slug, awardId, defaultDate }: { slug: string; awardId: string; defaultDate: string }) {
  const t = useT();
  return (
    <ActionForm action={endAwardAction} className="space-y-3" confirm={t("fees.scholarship.endConfirm")}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="awardId" value={awardId} />
      <TextField name="endDate" type="date" label={t("fees.scholarship.endDate")} hint={t("fees.scholarship.endHint")} required defaultValue={defaultDate} />
      <TextareaField name="reason" label={t("fees.reason")} hint={t("fees.staffReasonHint")} required maxLength={500} rows={2} />
      <SubmitButton variant="danger">{t("fees.scholarship.end")}</SubmitButton>
    </ActionForm>
  );
}
