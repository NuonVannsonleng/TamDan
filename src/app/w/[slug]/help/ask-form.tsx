"use client";
// Ask for help. Who can read the request is stated for the chosen topic before it can be sent.
import { useState } from "react";
import { Eye, Lock } from "lucide-react";
import { useT } from "@/components/i18n";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextareaField, TextField } from "@/components/form";
import { newRequestKey } from "../registration/reasons";
import { createRequestAction } from "./actions";
import { readersText } from "./readers";

interface Props {
  slug: string;
  topics: { id: string; name: string; description: string | null; confidential: boolean; agents: string[] }[];
  learners: { id: string; name: string }[];
  limits: { subject: number; body: number };
}

export function AskForm({ slug, topics, learners, limits }: Props) {
  const t = useT();
  const [topicId, setTopicId] = useState(topics.length === 1 ? topics[0].id : "");
  const [key] = useState<string>(newRequestKey);
  const topic = topics.find((x) => x.id === topicId);
  const ReadIcon = topic?.confidential ? Lock : Eye;
  return (
    <ActionForm action={createRequestAction} redirectTo={(d) => `/w/${slug}/help/${(d as { id: string }).id}`} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestKey" value={key} />
      <SelectField
        name="topicId"
        label={t("help.ask.topic")}
        required
        value={topicId}
        onChange={(e) => setTopicId(e.target.value)}
        placeholder={t("help.ask.topicPlaceholder")}
        options={topics.map((x) => ({ value: x.id, label: x.confidential ? t("help.ask.topicConfidential", { name: x.name }) : x.name }))}
        hint={topic?.description ?? undefined}
      />
      <div aria-live="polite" className="flex gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
        <ReadIcon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
        <div className="min-w-0">
          <p className="font-medium text-ink">{t("help.readers.title")}</p>
          <p className="break-words text-ink-muted">{topic ? readersText(t, topic) : t("help.readers.choose")}</p>
        </div>
      </div>
      {learners.length > 0 && (
        <SelectField name="aboutPersonId" label={t("help.ask.about")} placeholder={t("help.ask.aboutNone")} options={learners.map((l) => ({ value: l.id, label: l.name }))} />
      )}
      <TextField name="subject" label={t("help.ask.subject")} required maxLength={limits.subject} hint={t("help.ask.subjectHint", { n: limits.subject })} />
      <TextareaField name="body" label={t("help.ask.body")} required rows={5} maxLength={limits.body} hint={t("help.ask.bodyHint", { n: limits.body })} />
      <CheckboxField name="urgent" label={t("help.ask.urgent")} hint={t("help.ask.urgentHint")} />
      <SubmitButton className="w-full sm:w-auto">{t("help.ask.send")}</SubmitButton>
    </ActionForm>
  );
}
