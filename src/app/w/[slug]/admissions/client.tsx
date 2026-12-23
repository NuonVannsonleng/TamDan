"use client";
import { useId, useState } from "react";
import { Copy, Check } from "lucide-react";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField, TextareaField, inputClass } from "@/components/form";
import { useT } from "@/components/i18n";
import { Alert, buttonClass, cx } from "@/components/ui";
import { createCycleAction, decideApplicationAction, enrollApplicantAction, updateCycleAction } from "./actions";

type Opt = { value: string; label: string };

export function CycleForm({
  slug,
  campuses,
  programs,
  initial,
  cycleId,
  campusLocked,
}: {
  slug: string;
  campuses: Opt[];
  programs: Opt[];
  initial?: { name: string; campusId: string; programId: string; opensOn: string; closesOn: string; capacity: string; instructions: string };
  cycleId?: string;
  campusLocked?: boolean;
}) {
  const t = useT();
  const editing = !!cycleId;
  return (
    <ActionForm
      action={editing ? updateCycleAction : createCycleAction}
      redirectTo={editing ? undefined : (d) => `/w/${slug}/admissions/${(d as { id: string }).id}`}
      successMessage={editing ? t("common.saved") : undefined}
      className="space-y-4"
    >
      <input type="hidden" name="slug" value={slug} />
      {cycleId && <input type="hidden" name="cycleId" value={cycleId} />}
      <TextField name="name" label={t("admissions.cycle.name")} hint={t("admissions.cycle.nameHint")} required defaultValue={initial?.name} maxLength={120} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="campusId"
          label={t("admissions.cycle.campus")}
          required
          options={campuses}
          defaultValue={initial?.campusId ?? campuses[0]?.value}
          hint={campusLocked ? t("admissions.cycle.campusLockedHint") : undefined}
        />
        <SelectField name="programId" label={t("admissions.cycle.program")} options={programs} placeholder={t("admissions.cycle.noProgram")} defaultValue={initial?.programId ?? ""} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField name="opensOn" type="date" label={t("admissions.cycle.opensOn")} required defaultValue={initial?.opensOn} />
        <TextField name="closesOn" type="date" label={t("admissions.cycle.closesOn")} required defaultValue={initial?.closesOn} />
        <TextField name="capacity" type="number" inputMode="numeric" min={1} label={t("admissions.cycle.capacity")} hint={t("admissions.cycle.capacityHint")} defaultValue={initial?.capacity} />
      </div>
      <TextareaField name="instructions" label={t("admissions.cycle.instructions")} hint={t("admissions.cycle.instructionsHint")} defaultValue={initial?.instructions} maxLength={4000} rows={4} />
      <SubmitButton>{editing ? t("common.save") : t("admissions.cycle.create")}</SubmitButton>
    </ActionForm>
  );
}

export function CopyLink({ url, label }: { url: string; label: string }) {
  const t = useT();
  const id = useId();
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id={id} readOnly value={url} className={cx(inputClass, "font-mono text-xs sm:text-xs")} onFocus={(e) => e.currentTarget.select()} />
        <button
          type="button"
          className={buttonClass("secondary")}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? <Check aria-hidden className="h-4 w-4" /> : <Copy aria-hidden className="h-4 w-4" />}
          <span aria-live="polite">{copied ? t("common.copied") : t("common.copy")}</span>
        </button>
      </div>
    </div>
  );
}

export function DecisionForm({
  slug,
  applicationId,
  version,
  options,
  capacityFull,
}: {
  slug: string;
  applicationId: string;
  version: number;
  options: string[];
  capacityFull: boolean;
}) {
  const t = useT();
  const [to, setTo] = useState(options[0] ?? "");
  const [warn, setWarn] = useState(false);
  const noteRequired = to === "rejected" || to === "waitlisted";
  return (
    <ActionForm
      action={decideApplicationAction}
      onSuccess={(d) => setWarn(((d as { warnings?: string[] }).warnings ?? []).includes("capacityReached"))}
      className="space-y-4"
    >
      {warn && <Alert tone="warning">{t("admissions.decide.capacityReached")}</Alert>}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="version" value={version} />
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink">{t("admissions.decide.choose")}</legend>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {options.map((o) => (
            <label key={o} className={cx("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm", to === o ? "border-brand-600 bg-brand-50" : "border-line bg-white")}>
              <input type="radio" name="to" value={o} checked={to === o} onChange={() => setTo(o)} className="h-4 w-4 accent-brand-700" />
              {t(`admissions.decide.to.${o}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {to !== "under_review" && (
        <TextareaField
          name="note"
          label={t("admissions.decide.note")}
          hint={t("admissions.decide.noteHint")}
          required={noteRequired}
          maxLength={2000}
          rows={3}
        />
      )}
      {to === "accepted" && capacityFull && (
        <div className="space-y-3 rounded-lg border border-warn/30 bg-warn-50 p-3">
          <p className="text-sm text-warn">{t("admissions.decide.fullWarning")}</p>
          <CheckboxField name="override" label={t("admissions.decide.override")} />
          <TextField name="overrideReason" label={t("admissions.decide.overrideReason")} hint={t("admissions.decide.overrideReasonHint")} maxLength={500} />
        </div>
      )}
      <SubmitButton variant={to === "rejected" ? "danger" : "primary"}>{t("admissions.decide.save")}</SubmitButton>
    </ActionForm>
  );
}

export function EnrollForm({
  slug,
  applicationId,
  version,
  suggestedNumber,
  today,
  sections,
  canInvite,
  accountEmail,
}: {
  slug: string;
  applicationId: string;
  version: number;
  suggestedNumber: string;
  today: string;
  sections: Opt[];
  canInvite: boolean;
  accountEmail: string;
}) {
  const t = useT();
  const [done, setDone] = useState<null | { invited: boolean }>(null);
  return (
    <ActionForm action={enrollApplicantAction} onSuccess={(d) => setDone({ invited: !!(d as { invited?: boolean }).invited })} className="space-y-4">
      {done && <Alert tone="success">{done.invited ? t("admissions.enroll.doneInvited") : t("admissions.enroll.done")}</Alert>}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="version" value={version} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="studentNumber" label={t("admissions.enroll.studentNumber")} hint={t("admissions.enroll.studentNumberHint")} required defaultValue={suggestedNumber} autoComplete="off" maxLength={40} />
        <TextField name="startDate" type="date" label={t("admissions.enroll.startDate")} required defaultValue={today} />
      </div>
      <SelectField name="sectionId" label={t("admissions.enroll.section")} hint={t("admissions.enroll.sectionHint")} options={sections} placeholder={t("admissions.enroll.noSection")} defaultValue="" />
      {canInvite ? (
        <CheckboxField name="invite" label={t("admissions.enroll.invite")} hint={t("admissions.enroll.inviteHint", { email: accountEmail })} />
      ) : (
        <p className="text-sm text-ink-muted">{t("admissions.enroll.inviteUnavailable")}</p>
      )}
      <SubmitButton>{t("admissions.enroll.submit")}</SubmitButton>
    </ActionForm>
  );
}
