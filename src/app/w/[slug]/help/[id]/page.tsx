import { notFound } from "next/navigation";
import { Eye, EyeOff, Lock, RefreshCw, Send, Shuffle, Siren, UserRoundCheck, UserRoundX, type LucideIcon } from "lucide-react";
import { Badge, Card, CardHeader, cx, DefList, PageHeader } from "@/components/ui";
import { ActionButton, ActionForm, SelectField, SubmitButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { BODY_MAX, getRequest, HELP_STATUSES, type HelpEvent } from "@/server/services/help";
import type { TFn } from "@/lib/i18n";
import { fmtDateTime } from "../../attendance/format";
import { assignAction, statusAction, urgentAction } from "../actions";
import { EmergencyNote, HelpModuleOff, HelpStatusBadge, RequestFlags } from "../parts";
import { readersText } from "../readers";
import { MoveForm } from "./move-form";
import { ReplyForm } from "./reply-form";

/** Never the subject: a page title stays in the browser history of a shared computer. */
export async function generateMetadata() {
  return { title: (await getT())("help.title") };
}

const EVENT_ICON: Record<HelpEvent["kind"], LucideIcon> = { created: Send, status: RefreshCw, assigned: UserRoundCheck, topic: Shuffle, urgent: Siren };

function eventText(t: TFn, e: HelpEvent, mine: boolean): string {
  const status = (s: string | null) => t(`help.${mine ? "statusMine" : "status"}.${s}`);
  if (e.kind === "created") return t("help.event.created", { topic: e.new_value });
  if (e.kind === "status") return t("help.event.status", { from: status(e.old_value), to: status(e.new_value) });
  if (e.kind === "topic") return t("help.event.topic", { from: e.old_value, to: e.new_value });
  if (e.kind === "urgent") return t(e.new_value === "true" ? "help.event.urgentOn" : "help.event.urgentOff");
  return e.new_value ? t("help.event.assigned", { to: e.new_value }) : t("help.event.unassigned", { from: e.old_value });
}

export default async function RequestPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "help")) return <HelpModuleOff t={t} />;
  const locale = await getLocale();
  const r = await getRequest(ctx, id).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const { desk } = r;
  const base = `/w/${slug}/help`;
  const when = (d: Date) => fmtDateTime(locale, d, ctx.institution.timezone);
  const hidden = { slug, requestId: r.id, version: String(r.version) };
  const fields = Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  const me = desk?.assignable.find((p) => p.me);
  const ReadIcon = r.topic.confidential ? Lock : Eye;
  const facts: [string, string][] = [[t("help.request.topic"), r.topic.name]];
  if (desk) facts.unshift([t("help.request.requester"), desk.requester_name]);
  if (r.about_name) facts.push([t("help.request.about"), r.about_name]);
  if (desk) facts.push([t("help.request.campus"), desk.campus_name]);
  facts.push([t("help.request.sent"), when(r.created_at)]);
  const timeline = [...r.messages.map((m) => ({ at: m.created_at, m, e: null })), ...r.events.map((e) => ({ at: e.created_at, m: null, e }))].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  return (
    <>
      <PageHeader
        title={<span className="break-words">{r.subject}</span>}
        description={r.number}
        back={desk ? { href: `${base}/queue`, label: t("help.request.backQueue") } : { href: base, label: t("help.request.backMine") }}
        actions={
          <>
            <HelpStatusBadge status={r.status} mine={!r.staff} t={t} />
            <RequestFlags urgent={r.urgent} confidential={r.topic.confidential} t={t} />
          </>
        }
      />
      <div className={cx("grid gap-5", desk && "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]")}>
        <div className="min-w-0 space-y-5">
          {!desk && <EmergencyNote t={t} />}
          <Card className="p-4 sm:p-5">
            <DefList items={facts} />
            <div className="mt-4 flex gap-3 border-t border-line pt-4 text-sm">
              <ReadIcon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
              <div className="min-w-0">
                <p className="font-medium text-ink">{t("help.readers.title")}</p>
                <p className="break-words text-ink-muted">{readersText(t, { confidential: r.topic.confidential, agents: r.agents }, r.staff)}</p>
              </div>
            </div>
          </Card>
          <Card aria-labelledby="talk-title">
            <CardHeader id="talk-title" title={t("help.request.conversation")} />
            <ol className="space-y-3 p-4 sm:p-5">
              {timeline.map(({ m, e }) => {
                if (m)
                  return (
                    <li key={m.id} className={cx("rounded-lg border p-3", m.internal ? "border-dashed border-warn/40 bg-warn-50" : m.from_staff ? "border-brand-100 bg-brand-50" : "border-line bg-surface")}>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                        <span className="break-words text-sm font-medium text-ink">{m.mine ? t("help.request.you") : m.from_staff ? t("help.request.staff", { name: m.author }) : m.author}</span>
                        <time dateTime={new Date(m.created_at).toISOString()}>{when(m.created_at)}</time>
                        {m.internal && (
                          <Badge tone="warn" icon={EyeOff}>
                            {t("help.request.internal")}
                          </Badge>
                        )}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{m.body}</p>
                    </li>
                  );
                if (!e) return null;
                const Icon = e.kind === "assigned" && !e.new_value ? UserRoundX : EVENT_ICON[e.kind];
                return (
                  <li key={e.id} className="flex gap-2 px-1 text-xs text-ink-muted">
                    <Icon aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      {eventText(t, e, !r.staff)}
                      {e.by && ` ${t("help.event.by", { name: e.by })}`} · <time dateTime={new Date(e.created_at).toISOString()}>{when(e.created_at)}</time>
                    </span>
                  </li>
                );
              })}
            </ol>
          </Card>
          <Card aria-labelledby="reply-title">
            <CardHeader id="reply-title" title={t("help.request.reply")} />
            <div className="p-4 sm:p-5">
              <ReplyForm slug={slug} requestId={r.id} version={r.version} status={r.status} statuses={[...HELP_STATUSES]} maxLength={BODY_MAX} staffFor={desk?.requester_name ?? null} />
            </div>
          </Card>
        </div>
        {desk && (
          <Card aria-labelledby="handle-title" className="self-start">
            <CardHeader id="handle-title" title={t("help.request.handle")} />
            {/* Keyed by version: after a change the fields show what is saved. */}
            <div key={r.version} className="space-y-5 p-4 sm:p-5">
              <ActionForm action={statusAction} className="space-y-3">
                {fields}
                <SelectField name="status" label={t("help.request.status")} required defaultValue={r.status} options={HELP_STATUSES.map((s) => ({ value: s, label: t(`help.status.${s}`) }))} />
                <SubmitButton variant="secondary">{t("help.request.saveStatus")}</SubmitButton>
              </ActionForm>
              <div className="space-y-3 border-t border-line pt-5">
                {me && desk.assignee?.person_id !== me.person_id && (
                  <ActionButton action={assignAction} hidden={{ ...hidden, personId: me.person_id }} variant="primary" size="md">
                    {t("help.request.takeIt")}
                  </ActionButton>
                )}
                <ActionForm action={assignAction} className="space-y-3">
                  {fields}
                  <SelectField
                    name="personId"
                    label={t("help.request.assign")}
                    defaultValue={desk.assignee?.person_id ?? ""}
                    placeholder={t("help.request.nobody")}
                    options={desk.assignable.map((p) => ({ value: p.person_id, label: p.me ? t("help.request.me", { name: p.name }) : p.name }))}
                  />
                  <SubmitButton variant="secondary">{t("help.request.saveAssign")}</SubmitButton>
                </ActionForm>
              </div>
              <div className="border-t border-line pt-5">
                <ActionButton action={urgentAction} hidden={{ ...hidden, urgent: String(!r.urgent) }} size="md">
                  {t(r.urgent ? "help.request.clearUrgent" : "help.request.markUrgent")}
                </ActionButton>
              </div>
              {(r.topic.confidential || desk.moveTo.length > 0) && (
                <div className="border-t border-line pt-5">
                  <h3 className="mb-2 text-sm font-semibold text-ink">{t("help.request.move")}</h3>
                  {r.topic.confidential ? (
                    <p className="text-sm text-ink-muted">{t("help.request.moveLocked")}</p>
                  ) : (
                    <MoveForm slug={slug} requestId={r.id} version={r.version} topics={desk.moveTo.map((x) => ({ value: x.id, label: x.confidential ? t("help.ask.topicConfidential", { name: x.name }) : x.name }))} />
                  )}
                </div>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
