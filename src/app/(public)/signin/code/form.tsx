"use client";
import { useState } from "react";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { clearingOtherAccounts } from "@/components/offline/sign-in";
import { signInCodeAction } from "../../actions";

export function SecondStepForm({ next }: { next?: string }) {
  const t = useT();
  const [recovery, setRecovery] = useState(false);
  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight text-heading">{t("twoStep.code.title")}</h1>
      <p className="mb-4 mt-1 text-sm text-ink-muted">{t(recovery ? "twoStep.code.recoveryBody" : "twoStep.code.body")}</p>
      {/* A new form for each kind of code, so an old error or half a code doesn't stay behind. */}
      <ActionForm key={String(recovery)} action={clearingOtherAccounts(signInCodeAction)} redirectTo={(d) => (d as { next: string }).next} className="space-y-4">
        <input type="hidden" name="next" value={next ?? ""} />
        {recovery ? (
          <TextField name="code" label={t("twoStep.code.recoveryLabel")} required autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={30} />
        ) : (
          <TextField name="code" label={t("twoStep.code.label")} required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={7} />
        )}
        <SubmitButton className="w-full">{t("twoStep.code.submit")}</SubmitButton>
      </ActionForm>
      <p className="mt-3 text-center">
        <button type="button" onClick={() => setRecovery(!recovery)} className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          {t(recovery ? "twoStep.code.useApp" : "twoStep.code.useRecovery")}
        </button>
      </p>
    </>
  );
}
