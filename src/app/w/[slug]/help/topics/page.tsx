import { notFound } from "next/navigation";
import { Archive, Lock, Tags, TriangleAlert } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionButton, ActionForm, CheckboxField, SubmitButton, TextareaField, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { canManageTopics, canSeeTopics, listTopics, type Topic } from "@/server/services/help";
import type { TFn } from "@/lib/i18n";
import { fmtDateTime } from "../../attendance/format";
import { archiveTopicAction, createTopicAction, removeAgentAction, updateTopicAction } from "../actions";
import { HelpModuleOff, HelpTabs } from "../parts";
import { AddAgentForm } from "./agent-form";

export async function generateMetadata() {
  return { title: (await getT())("help.topics.title") };
}

function TopicFields({ topic, t }: { topic?: Topic; t: TFn }) {
  return (
    <>
      <TextField name="name" label={t("help.topics.name")} required maxLength={80} defaultValue={topic?.name} />
      <TextareaField name="description" label={t("help.topics.description")} hint={t("help.topics.descriptionHint")} maxLength={300} rows={2} defaultValue={topic?.description ?? ""} />
      <TextField name="sort" label={t("help.topics.sort")} hint={t("help.topics.sortHint")} required type="number" min={0} max={999} inputMode="numeric" defaultValue={topic?.sort ?? 0} />
      {topic?.confidential ? (
        <>
          <input type="hidden" name="confidential" value="true" />
          <p className="text-sm text-ink-muted">{t("help.topics.confidentialFixed")}</p>
        </>
      ) : (
        <CheckboxField name="confidential" label={t("help.topics.confidential")} hint={t("help.topics.confidentialHint")} />
      )}
    </>
  );
}

/** Topic managers edit; agents see the topics they answer and who else can read them. */
export default async function TopicsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "help")) return <HelpModuleOff t={t} />;
  if (!canSeeTopics(ctx)) notFound();
  const manage = canManageTopics(ctx);
  const locale = await getLocale();
  const topics = await listTopics(ctx);
  return (
    <>
      <PageHeader title={t("help.topics.title")} description={t(manage ? "help.topics.intro" : "help.topics.introAgent")} />
      <HelpTabs ctx={ctx} current="topics" t={t} />
      <div className="space-y-5">
        {manage && (
          <Card>
            <details open={topics.length === 0}>
              <summary className="flex min-h-12 cursor-pointer items-center px-4 py-3 text-base font-semibold text-brand-700 sm:px-5">{t("help.topics.add")}</summary>
              <ActionForm action={createTopicAction} resetOnSuccess successMessage={t("help.topics.created")} className="max-w-xl space-y-4 border-t border-line p-4 sm:p-5">
                <input type="hidden" name="slug" value={slug} />
                <TopicFields t={t} />
                <SubmitButton>{t("help.topics.create")}</SubmitButton>
              </ActionForm>
            </details>
          </Card>
        )}
        {topics.length === 0 && (
          <Card>
            <EmptyState icon={Tags} title={t("help.topics.empty")} body={t("help.topics.emptyBody")} />
          </Card>
        )}
        {topics.map((topic) => (
          <TopicCard key={topic.id} topic={topic} slug={slug} manage={manage} t={t} when={(d) => fmtDateTime(locale, d, ctx.institution.timezone)} />
        ))}
      </div>
    </>
  );
}

function TopicCard({ topic, slug, manage, t, when }: { topic: Topic; slug: string; manage: boolean; t: TFn; when: (d: string) => string }) {
  const hidden = { slug, topicId: topic.id };
  return (
    <Card aria-labelledby={`topic-${topic.id}`}>
      <CardHeader
        id={`topic-${topic.id}`}
        title={<span className="break-words">{topic.name}</span>}
        description={topic.description}
        actions={
          <>
            {topic.confidential && (
              <Badge tone="navy" icon={Lock}>
                {t("help.confidential")}
              </Badge>
            )}
            {topic.archived_at && (
              <Badge tone="neutral" icon={Archive}>
                {t("help.topics.archived")}
              </Badge>
            )}
          </>
        }
      />
      <div className="space-y-4 p-4 sm:p-5">
        <div>
          <h3 className="text-sm font-semibold text-ink">{t("help.topics.agents")}</h3>
          <p className="text-sm text-ink-muted">{t("help.topics.agentsHint")}</p>
          {!topic.agents.some((a) => a.has_access) && (
            <Alert tone={topic.confidential ? "warning" : "info"} className="mt-2">
              {t(topic.confidential ? "help.topics.noAgentsConfidential" : "help.topics.noAgents")}
            </Alert>
          )}
          {topic.agents.length > 0 && (
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {topic.agents.map((a) => (
                <li key={a.person_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 text-sm">
                    <p className="break-words font-medium text-ink">{a.name}</p>
                    <p className="break-words text-xs text-ink-muted">{t("help.topics.added", { date: when(a.added_at), name: a.added_by })}</p>
                    {!a.has_access && (
                      <Badge tone="warn" icon={TriangleAlert}>
                        {t("help.topics.noAccess")}
                      </Badge>
                    )}
                  </div>
                  {manage && (
                    <ActionButton action={removeAgentAction} hidden={{ ...hidden, personId: a.person_id }} confirm={t("help.topics.removeAgentConfirm", { name: a.name })}>
                      {t("help.topics.removeAgent")}
                    </ActionButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        {manage && !topic.archived_at && <AddAgentForm slug={slug} topicId={topic.id} confidential={topic.confidential} />}
        {manage && (
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">{t("help.topics.edit")}</summary>
            <ActionForm action={updateTopicAction} successMessage={t("help.topics.saved")} className="mt-2 max-w-xl space-y-4">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="topicId" value={topic.id} />
              <TopicFields topic={topic} t={t} />
              <SubmitButton>{t("help.topics.save")}</SubmitButton>
            </ActionForm>
            <div className="mt-4 border-t border-line pt-4">
              {topic.archived_at ? (
                <ActionButton action={archiveTopicAction} hidden={{ ...hidden, archived: "false" }} size="md">
                  {t("help.topics.restore")}
                </ActionButton>
              ) : (
                <ActionButton action={archiveTopicAction} hidden={{ ...hidden, archived: "true" }} size="md" confirm={t("help.topics.archiveConfirm")}>
                  {t("help.topics.archive")}
                </ActionButton>
              )}
            </div>
          </details>
        )}
      </div>
    </Card>
  );
}
