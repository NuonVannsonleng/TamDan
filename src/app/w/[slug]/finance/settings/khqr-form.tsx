"use client";
import { useState } from "react";
import { ActionForm, CheckboxField, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { BAKONG_ACCOUNT } from "@/lib/khqr-account";
import type { KhqrSettings } from "@/server/services/online-payments";
import { saveKhqrSettingsAction } from "./actions";

export function KhqrForm({ slug, s }: { slug: string; s: KhqrSettings }) {
  const t = useT();
  const [account, setAccount] = useState(s.account ?? "");
  // A mistyped account is refused by the server; only a real change needs the question.
  const moved = BAKONG_ACCOUNT.test(account.trim()) && account.trim() !== (s.account ?? "");
  return (
    <ActionForm action={saveKhqrSettingsAction} successMessage={t("common.saved")} confirm={moved ? t("khqr.settings.confirm", { account: account.trim() }) : undefined} className="space-y-5">
      <input type="hidden" name="slug" value={slug} />
      <CheckboxField name="enabled" label={t("khqr.settings.enabled")} hint={t("khqr.settings.enabledHint")} defaultChecked={s.enabled} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="account"
          label={t("khqr.settings.account")}
          hint={t("khqr.settings.accountHint")}
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          maxLength={32}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
        />
        <TextField name="name" label={t("khqr.settings.name")} hint={t("khqr.settings.nameHint")} defaultValue={s.name ?? ""} maxLength={25} autoComplete="off" />
        <TextField name="city" label={t("khqr.settings.city")} hint={t("khqr.settings.cityHint")} defaultValue={s.city ?? ""} maxLength={15} autoComplete="off" />
      </div>
      <details open={!!s.merchantId}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700">{t("khqr.settings.merchant")}</summary>
        <p className="mb-3 text-sm text-ink-muted">{t("khqr.settings.merchantHint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="merchantId" label={t("khqr.settings.merchantId")} defaultValue={s.merchantId ?? ""} maxLength={32} autoComplete="off" />
          <TextField name="bank" label={t("khqr.settings.bank")} defaultValue={s.bank ?? ""} maxLength={32} autoComplete="off" />
        </div>
      </details>
      <SubmitButton>{t("common.save")}</SubmitButton>
    </ActionForm>
  );
}
