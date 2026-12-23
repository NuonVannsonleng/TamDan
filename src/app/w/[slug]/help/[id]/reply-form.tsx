"use client";
// Reply to a request. Staff choose between a reply and an internal note, and may change the status
// in the same step. The key changes only after a successful save, so a retry never writes twice.
import { useState } from "react";
import { EyeOff } from "lucide-react";
import { useT } from "@/components/i18n";
import { ActionForm, SelectField, SubmitButton, TextareaField } from "@/components/form";
import { cx } from "@/components/ui";
import type { HelpStatus } from "@/server/services/help";
import { newRequestKey } from "../../registration/reasons";
import { replyAction } from "../actions";

interface Props {
  slug: string;
  requestId: string;
  version: number;
  status: HelpStatus;
  statuses: HelpStatus[];
  maxLength: number;
  /** The requester's name when staff write; null when the requester writes. */
  staffFor: string | null;
}

export function ReplyForm({ slug, requestId, version, status, statuses, maxLength, staffFor }: Props) {
  const t = useT();
  const [key, setKey] = useState<string>(newRequestKey);
  const [internal, setInternal] = useState(false);
  const option = (value: boolean, label: string, hint?: string) => (
    <label className={cx("flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm", internal === value ? "border-brand-700 bg-brand-50" : "border-line bg-white hover:bg-surface")}>
      <input type="radio" name="internal" value={value ? "true" : ""} checked={internal === value} onChange={() => setInternal(value)} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700" />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 break-words font-medium text-ink">
          {value && <EyeOff aria-hidden className="h-4 w-4 shrink-0" />}
          {label}
        </span>
        {hint && <span className="block text-ink-muted">{hint}</span>}
      </span>
    </label>
  );
  return (
    <ActionForm
      action={replyAction}
      successMessage={t(internal ? "help.request.noteOk" : "help.request.sentOk")}
      resetOnSuccess
      onSuccess={() => {
        setKey(newRequestKey());
        setInternal(false);
      }}
      className="space-y-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="requestKey" value={key} />
      {staffFor !== null && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t("help.request.sendTo")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {option(false, t("help.request.toRequester", { name: staffFor }))}
            {option(true, t("help.request.toStaff"), t("help.request.toStaffHint"))}
          </div>
        </fieldset>
      )}
      <TextareaField name="body" label={t("help.request.message")} required rows={4} maxLength={maxLength} />
      {staffFor !== null && !internal && (
        <SelectField
          name="nextStatus"
          label={t("help.request.after")}
          placeholder={t("help.request.afterKeep", { status: t(`help.status.${status}`) })}
          options={statuses.filter((s) => s !== status).map((s) => ({ value: s, label: t("help.request.afterSet", { status: t(`help.status.${s}`) }) }))}
        />
      )}
      {staffFor === null && (status === "waiting" || status === "resolved") && <p className="text-sm text-ink-muted">{t("help.request.replyReopens")}</p>}
      <SubmitButton className="w-full sm:w-auto">{t(internal ? "help.request.saveNote" : "help.request.send")}</SubmitButton>
    </ActionForm>
  );
}
