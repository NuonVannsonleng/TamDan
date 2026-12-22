"use client";
import { useState } from "react";
import { useT } from "@/components/i18n";
import { ActionForm, SubmitButton } from "@/components/form";
import { PersonPicker } from "@/components/person-picker";
import { addAgentAction, findAgentAction } from "../actions";

export function AddAgentForm({ slug, topicId, confidential }: { slug: string; topicId: string; confidential: boolean }) {
  const t = useT();
  // A fresh picker after each added agent.
  const [round, setRound] = useState(0);
  return (
    <ActionForm action={addAgentAction} onSuccess={() => setRound((n) => n + 1)} successMessage={t("help.topics.agentAdded")} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="topicId" value={topicId} />
      <PersonPicker key={round} name="personId" label={t("help.topics.addAgent")} hint={t("help.topics.addAgentHint")} search={(q) => findAgentAction(slug, q)} />
      {confidential && <p className="text-sm text-ink-muted">{t("help.topics.addAgentWarning")}</p>}
      <SubmitButton variant="secondary">{t("help.topics.addAgentSave")}</SubmitButton>
    </ActionForm>
  );
}
