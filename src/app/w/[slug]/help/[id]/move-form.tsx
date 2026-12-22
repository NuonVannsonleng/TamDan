"use client";
import { useT } from "@/components/i18n";
import { ActionForm, SelectField, SubmitButton } from "@/components/form";
import { moveAction } from "../actions";

/** After a move to a confidential topic the mover may lose access, so they return to the queue. */
export function MoveForm({ slug, requestId, version, topics }: { slug: string; requestId: string; version: number; topics: { value: string; label: string }[] }) {
  const t = useT();
  return (
    <ActionForm
      action={moveAction}
      confirm={t("help.request.moveConfirm")}
      redirectTo={(d) => ((d as { stillVisible: boolean }).stillVisible ? undefined : `/w/${slug}/help/queue?moved=1`)}
      className="space-y-3"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="version" value={version} />
      <SelectField name="topicId" label={t("help.request.moveTo")} required placeholder={t("help.ask.topicPlaceholder")} options={topics} hint={t("help.request.moveHint")} />
      <SubmitButton variant="secondary">{t("help.request.moveSave")}</SubmitButton>
    </ActionForm>
  );
}
