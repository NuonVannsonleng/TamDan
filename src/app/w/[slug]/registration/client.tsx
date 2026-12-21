"use client";
// Learner add/drop with a confirmation step, and the staff exception form with a check preview.
// Each attempt carries a request key made once per attempt: a double tap or a retry after a lost
// response replays the first request instead of registering twice.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, WifiOff } from "lucide-react";
import { useT } from "@/components/i18n";
import { ActionForm, SelectField, SubmitButton, TextareaField } from "@/components/form";
import { Alert, buttonClass } from "@/components/ui";
import type { ActionResult } from "@/server/errors";
import type { Reason } from "@/server/services/registration";
import { addSectionAction, checkAddAction, dropSectionAction, overrideAddAction } from "./actions";
import { newRequestKey, reasonText } from "./reasons";

type Mode = "add" | "drop";

export function RegisterButton({ slug, mode, id, confirmText, disabled }: { slug: string; mode: Mode; id: string; confirmText: string; disabled?: boolean }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [key, setKey] = useState<string>(newRequestKey);
  const [error, setError] = useState<{ message: string; reasons: Reason[] } | null>(null);
  const [offline, setOffline] = useState(false);
  const [done, setDone] = useState(false);

  const submit = () => {
    setError(null);
    setOffline(false);
    start(async () => {
      let res: ActionResult<{ enrollmentId: string; replayed: boolean }>;
      try {
        res = mode === "add" ? await addSectionAction(slug, { sectionId: id, requestKey: key }) : await dropSectionAction(slug, { enrollmentId: id, requestKey: key });
      } catch {
        // Unknown outcome: keep the same key so Retry cannot register twice.
        setOffline(true);
        return;
      }
      setConfirming(false);
      if (!res.ok) {
        setError({ message: res.error.message, reasons: (res.error.data?.reasons as Reason[] | undefined) ?? [] });
        setKey(newRequestKey());
        return;
      }
      setDone(true);
      setKey(newRequestKey());
      router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      {!confirming ? (
        <button
          type="button"
          disabled={disabled || pending}
          onClick={() => {
            setDone(false);
            setConfirming(true);
          }}
          className={buttonClass(mode === "add" ? "primary" : "secondary", "sm", "min-h-10 w-full sm:w-auto")}
        >
          {t(mode === "add" ? "registration.action.add" : "registration.action.drop")}
        </button>
      ) : (
        <div role="alertdialog" aria-label={confirmText} className="rounded-lg border border-line bg-surface p-3 text-sm">
          <p className="mb-2 font-medium text-ink">{confirmText}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" autoFocus disabled={pending} onClick={submit} className={buttonClass(mode === "add" ? "primary" : "danger", "sm", "min-h-10")}>
              {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
              {t("common.confirm")}
            </button>
            <button type="button" disabled={pending} onClick={() => setConfirming(false)} className={buttonClass("secondary", "sm", "min-h-10")}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      {offline && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-sm text-warn">
          <WifiOff aria-hidden className="h-4 w-4" />
          <span className="flex-1">{t("common.connectionLost")}</span>
          <button type="button" className={buttonClass("secondary", "sm")} onClick={submit}>
            {t("common.retry")}
          </button>
        </div>
      )}
      {error && (
        <Alert tone="error" title={error.message}>
          {error.reasons.length > 0 && (
            <ul className="list-disc pl-4">
              {error.reasons.map((r, i) => (
                <li key={i}>{reasonText(t, r)}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {done && <Alert tone="success">{t(mode === "add" ? "registration.action.added" : "registration.action.dropped")}</Alert>}
    </div>
  );
}

export function OverrideAddForm({
  slug,
  students,
  sections,
}: {
  slug: string;
  students: { value: string; label: string }[];
  sections: { value: string; label: string }[];
}) {
  const t = useT();
  const [personId, setPersonId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [key, setKey] = useState<string>(newRequestKey);
  const [preview, setPreview] = useState<{ reasons: Reason[] } | { error: string } | null>(null);
  const [checking, startCheck] = useTransition();

  const check = () =>
    startCheck(async () => {
      try {
        const res = await checkAddAction(slug, { sectionId, personId });
        setPreview(res.ok ? { reasons: res.data.reasons } : { error: res.error.message });
      } catch {
        setPreview({ error: t("common.connectionLost") });
      }
    });

  return (
    <ActionForm
      action={overrideAddAction}
      resetOnSuccess
      successMessage={t("registration.override.added")}
      confirm={t("registration.override.confirm")}
      onSuccess={() => {
        setKey(newRequestKey());
        setPreview(null);
        setPersonId("");
        setSectionId("");
      }}
      className="space-y-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestKey" value={key} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="personId"
          label={t("registration.override.student")}
          required
          options={students}
          placeholder="—"
          value={personId}
          onChange={(e) => {
            setPersonId(e.target.value);
            setPreview(null);
          }}
        />
        <SelectField
          name="sectionId"
          label={t("registration.override.section")}
          required
          options={sections}
          placeholder="—"
          value={sectionId}
          onChange={(e) => {
            setSectionId(e.target.value);
            setPreview(null);
          }}
        />
      </div>
      <TextareaField name="reason" label={t("registration.override.reason")} hint={t("registration.override.reasonHint")} required maxLength={500} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!personId || !sectionId || checking} onClick={check} className={buttonClass("secondary", "md")}>
          {checking && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
          {t("registration.override.preview")}
        </button>
        <SubmitButton>{t("registration.override.add")}</SubmitButton>
      </div>
      <div aria-live="polite">
        {preview && "error" in preview && (
<Alert tone="error">{preview.error}</Alert>
        )}
        {preview && "reasons" in preview && preview.reasons.length > 0 && (
          <Alert tone="warning" title={t("registration.override.checks")}>
            <ul className="list-disc pl-4">
              {preview.reasons.map((r, i) => (
                <li key={i}>{reasonText(t, r)}</li>
              ))}
            </ul>
          </Alert>
        )}
        {preview && "reasons" in preview && preview.reasons.length === 0 && (
<Alert tone="success">{t("registration.override.allPass")}</Alert>
        )}
      </div>
    </ActionForm>
  );
}
