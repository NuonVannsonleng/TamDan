"use client";
// Choose a substitute. People who can't open the register in TamDan are marked before and after
// they are chosen, so nobody is surprised on the day.
import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useT } from "@/components/i18n";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Alert, Badge, cx } from "@/components/ui";
import type { RegisterAccess } from "@/server/services/cover";
import { assignCoverAction } from "./actions";

export interface Choice {
  id: string;
  name: string;
  jobTitle: string;
  access: RegisterAccess;
  teachesThis: boolean;
}

export function AssignCoverForm({ slug, sessionId, absentPersonId, current, note, choices }: { slug: string; sessionId: string; absentPersonId: string; current: { id: string; personId: string } | null; note: string | null; choices: Choice[] }) {
  const t = useT();
  const [picked, setPicked] = useState(current?.personId ?? "");
  const person = choices.find((c) => c.id === picked);
  return (
    <ActionForm action={assignCoverAction} redirectTo={`/w/${slug}/cover`} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="absentPersonId" value={absentPersonId} />
      <input type="hidden" name="currentCoverId" value={current?.id ?? ""} />
      <fieldset>
        <legend className="text-sm font-medium text-ink">{t("leave.cover.choose")}</legend>
        <p className="mb-2 text-xs text-ink-muted">{t("leave.cover.chooseHint")}</p>
        <div className="space-y-2">
          {choices.map((c) => (
            <label key={c.id} className={cx("flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3", picked === c.id ? "border-brand-700 bg-brand-50" : "border-line bg-white hover:bg-surface")}>
              <input type="radio" name="coverPersonId" value={c.id} checked={picked === c.id} onChange={() => setPicked(c.id)} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700" />
              <span className="min-w-0 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words text-ink">{c.name}</span>
                  {current?.personId === c.id && <Badge tone="brand">{t("leave.cover.current")}</Badge>}
                  {c.teachesThis && <Badge tone="navy">{t("leave.cover.teachesThis")}</Badge>}
                </span>
                <span className="block break-words text-ink-muted">{c.jobTitle}</span>
                {c.access !== "ok" && (
                  <span className="mt-1 flex items-start gap-1.5 text-warn">
                    <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                    {t(`leave.cover.access.${c.access}`)}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div aria-live="polite">{person && person.access !== "ok" && <Alert tone="warning">{t("leave.cover.accessWarning", { name: person.name })}</Alert>}</div>
      <TextField name="note" label={t("leave.cover.note")} hint={t("leave.cover.noteHint")} maxLength={300} defaultValue={note ?? ""} />
      <SubmitButton className="w-full sm:w-auto">{t("leave.cover.save")}</SubmitButton>
    </ActionForm>
  );
}
