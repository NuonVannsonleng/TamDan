"use client";
// Client pieces of the progression pages: forms that redirect to the record they create, and the
// promotion decisions table (decision, target section and programme per learner).
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField, inputClass } from "@/components/form";
import { Badge, Button } from "@/components/ui";
import { useT } from "@/components/i18n";
import { createRunAction, generateCardAction, saveDecisionsAction } from "./actions";

export function NewDraftForm({ slug, personId, periodId, label }: { slug: string; personId: string; periodId: string; label: string }) {
  return (
    <ActionForm action={generateCardAction} redirectTo={(d) => `/w/${slug}/progression/report-cards/${(d as { id: string }).id}`}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="periodId" value={periodId} />
      <SubmitButton variant="secondary">{label}</SubmitButton>
    </ActionForm>
  );
}

type Opt = { value: string; label: string };

export function CreateRunForm({ slug, sections, periods, today }: { slug: string; sections: Opt[]; periods: Opt[]; today: string }) {
  const t = useT();
  return (
    <ActionForm action={createRunAction} className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5" redirectTo={(d) => `/w/${slug}/progression/promotion/${(d as { id: string }).id}`}>
      <input type="hidden" name="slug" value={slug} />
      <SelectField name="fromSectionId" label={t("progression.promotion.from")} required placeholder="" options={sections} hint={t("progression.promotion.fromHint")} className="sm:col-span-2" />
      <TextField name="effectiveDate" label={t("progression.promotion.effective")} type="date" required defaultValue={today} hint={t("progression.promotion.effectiveHint")} />
      <SelectField name="toPeriodId" label={t("progression.promotion.toPeriod")} placeholder={t("progression.promotion.none")} options={periods} />
      <SelectField name="promoteSectionId" label={t("progression.promotion.promoteTo")} placeholder={t("progression.promotion.chooseLater")} options={sections} hint={t("progression.promotion.promoteToHint")} />
      <SelectField name="repeatSectionId" label={t("progression.promotion.repeatIn")} placeholder={t("progression.promotion.chooseLater")} options={sections} />
      <TextareaField name="note" label={t("progression.promotion.note")} maxLength={500} className="sm:col-span-2" />
      <div className="sm:col-span-2">
        <SubmitButton>{t("progression.promotion.createSubmit")}</SubmitButton>
        <p className="mt-2 text-xs text-ink-muted">{t("progression.promotion.createHint")}</p>
      </div>
    </ActionForm>
  );
}

export interface DecisionInput {
  personId: string;
  name: string;
  studentNumber: string;
  passed: boolean | null;
  decision: string;
  targetSectionId: string | null;
  targetProgramId: string | null;
  note: string | null;
}

const NEEDS_TARGET = new Set(["promote", "repeat"]);

function DecisionRow({ d, sections, programs }: { d: DecisionInput; sections: Opt[]; programs: Opt[] }) {
  const t = useT();
  const [decision, setDecision] = useState(d.decision);
  const needs = NEEDS_TARGET.has(decision);
  const id = d.personId;
  return (
    <li className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))] sm:px-5">
      <input type="hidden" name="person" value={id} />
      <div className="min-w-0">
        <p className="break-words font-medium">{d.name}</p>
        <p className="font-mono text-xs text-ink-muted">{d.studentNumber}</p>
        <p className="mt-1">
          {d.passed === null ? (
            <Badge>{t("progression.promotion.noResult")}</Badge>
          ) : d.passed ? (
            <Badge tone="ok">{t("progression.promotion.passed")}</Badge>
          ) : (
            <Badge tone="danger">{t("progression.promotion.notPassed")}</Badge>
          )}
        </p>
      </div>
      <div className="min-w-0">
        <label htmlFor={`dec-${id}`} className="mb-1 block text-sm font-medium">
          {t("progression.promotion.decision")}
        </label>
        <select id={`dec-${id}`} name={`decision.${id}`} value={decision} onChange={(e) => setDecision(e.target.value)} className={inputClass}>
          {(["promote", "repeat", "graduate", "withdraw", "hold"] as const).map((x) => (
            <option key={x} value={x}>
              {t(`progression.decision.${x}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-0">
        <label htmlFor={`tgt-${id}`} className="mb-1 block text-sm font-medium">
          {t("progression.promotion.target")}
        </label>
        <select id={`tgt-${id}`} name={`target.${id}`} defaultValue={d.targetSectionId ?? ""} disabled={!needs} className={inputClass} aria-describedby={needs ? undefined : `tgt-${id}-hint`}>
          <option value="">{t("progression.promotion.chooseSection")}</option>
          {sections.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        {!needs && (
          <p id={`tgt-${id}-hint`} className="mt-1 text-xs text-ink-muted">
            {t("progression.promotion.noTargetNeeded")}
          </p>
        )}
      </div>
      <div className="min-w-0">
        <label htmlFor={`prg-${id}`} className="mb-1 block text-sm font-medium">
          {t("progression.promotion.program")}
        </label>
        <select id={`prg-${id}`} name={`program.${id}`} defaultValue={d.targetProgramId ?? ""} disabled={!needs} className={inputClass}>
          <option value="">{t("progression.promotion.keepProgram")}</option>
          {programs.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-0 sm:col-span-4">
        <label htmlFor={`note-${id}`} className="sr-only">
          {t("progression.promotion.noteFor", { name: d.name })}
        </label>
        <input id={`note-${id}`} name={`note.${id}`} defaultValue={d.note ?? ""} maxLength={300} placeholder={t("progression.promotion.notePlaceholder")} className={inputClass} />
      </div>
    </li>
  );
}

export function DecisionsTable({ slug, runId, decisions, sections, programs }: { slug: string; runId: string; decisions: DecisionInput[]; sections: Opt[]; programs: Opt[] }) {
  const t = useT();
  const [promoteUnknown, setPromoteUnknown] = useState(false);
  const onHold = decisions.filter((d) => d.passed === null && d.decision === "hold");
  return (
    <ActionForm action={saveDecisionsAction} successMessage={t("progression.promotion.saved")}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="runId" value={runId} />
      {onHold.length > 0 && !promoteUnknown && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-warn-50 px-4 py-3 text-sm sm:px-5">
          <p className="min-w-0 flex-1">{t("progression.promotion.onHoldInfo", { n: onHold.length })}</p>
          <Button variant="secondary" size="sm" className="min-h-11" onClick={() => setPromoteUnknown(true)}>
            {t("progression.promotion.promoteOnHold", { n: onHold.length })}
          </Button>
        </div>
      )}
      <ul className="divide-y divide-line">
        {decisions.map((d) => {
          const flip = promoteUnknown && d.passed === null && d.decision === "hold";
          return <DecisionRow key={`${d.personId}${flip ? ":promote" : ""}`} d={flip ? { ...d, decision: "promote" } : d} sections={sections} programs={programs} />;
        })}
      </ul>
      <div className="border-t border-line p-4 sm:p-5">
        <SubmitButton variant="secondary">{t("progression.promotion.save")}</SubmitButton>
      </div>
    </ActionForm>
  );
}
