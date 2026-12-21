"use client";
import { useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { ActionForm, TextField, TextareaField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { buttonClass } from "@/components/ui";
import { saveApplicationAction } from "./actions";

export interface ApplicationFormValues {
  givenName: string;
  familyName: string;
  localName: string;
  birthDate: string;
  email: string;
  phone: string;
  guardianName: string;
  guardianPhone: string;
  previousSchool: string;
  statement: string;
}

function Buttons({ onMode }: { onMode: (m: "draft" | "submit") => void }) {
  const t = useT();
  const { pending } = useFormState();
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <button type="submit" disabled={pending} onClick={() => onMode("submit")} className={buttonClass("primary", "lg")}>
        {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
        {t("admissions.apply.submit")}
      </button>
      <button type="submit" disabled={pending} onClick={() => onMode("draft")} className={buttonClass("secondary", "lg")}>
        {t("admissions.apply.saveDraft")}
      </button>
    </div>
  );
}

export function ApplicationForm({
  slug,
  cycleId,
  initial,
  version: initialVersion,
  maxStatement,
}: {
  slug: string;
  cycleId: string;
  initial: ApplicationFormValues;
  version: number | null;
  maxStatement: number;
}) {
  const t = useT();
  const modeRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState<number | null>(initialVersion);
  const [saved, setSaved] = useState(false);
  return (
    <ActionForm
      action={saveApplicationAction}
      redirectTo={(d) => ((d as { status: string }).status === "submitted" ? "/applications?submitted=1" : undefined)}
      onSuccess={(d) => {
        const r = d as { status: string; version: number };
        setVersion(r.version);
        setSaved(r.status === "draft");
      }}
      refresh={false}
      className="space-y-5"
    >
      {saved && (
        <p role="status" className="rounded-lg border border-ok/20 bg-ok-50 px-4 py-3 text-sm text-ok">
          {t("admissions.apply.draftSaved")}
        </p>
      )}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="cycleId" value={cycleId} />
      <input type="hidden" name="version" value={version ?? ""} />
      <input type="hidden" name="mode" ref={modeRef} defaultValue="submit" />
      <fieldset className="space-y-4">
        <legend className="mb-1 text-base font-semibold text-ink">{t("admissions.apply.aboutApplicant")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="givenName" label={t("admissions.field.givenName")} required defaultValue={initial.givenName} maxLength={80} autoComplete="off" />
          <TextField name="familyName" label={t("admissions.field.familyName")} required defaultValue={initial.familyName} maxLength={80} autoComplete="off" />
        </div>
        <TextField name="localName" label={t("admissions.field.localName")} hint={t("admissions.field.localNameHint")} defaultValue={initial.localName} maxLength={160} lang="km" autoComplete="off" />
        <TextField name="birthDate" type="date" label={t("admissions.field.birthDate")} required defaultValue={initial.birthDate} />
        <TextField name="previousSchool" label={t("admissions.field.previousSchool")} defaultValue={initial.previousSchool} maxLength={160} />
      </fieldset>
      <fieldset className="space-y-4">
        <legend className="mb-1 text-base font-semibold text-ink">{t("admissions.apply.contact")}</legend>
        <p className="text-sm text-ink-muted">{t("admissions.apply.contactHint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="email" type="email" label={t("admissions.field.email")} defaultValue={initial.email} maxLength={254} autoComplete="email" />
          <TextField name="phone" type="tel" label={t("admissions.field.phone")} defaultValue={initial.phone} maxLength={40} autoComplete="tel" />
          <TextField name="guardianName" label={t("admissions.field.guardianName")} defaultValue={initial.guardianName} maxLength={160} />
          <TextField name="guardianPhone" type="tel" label={t("admissions.field.guardianPhone")} defaultValue={initial.guardianPhone} maxLength={40} />
        </div>
      </fieldset>
      <TextareaField
        name="statement"
        label={t("admissions.field.statement")}
        hint={t("admissions.field.statementHint", { max: maxStatement })}
        defaultValue={initial.statement}
        maxLength={maxStatement}
        rows={6}
      />
      <p className="text-xs text-ink-muted">{t("admissions.apply.privacy")}</p>
      <Buttons
        onMode={(m) => {
          if (modeRef.current) modeRef.current.value = m;
          setSaved(false);
        }}
      />
    </ActionForm>
  );
}
