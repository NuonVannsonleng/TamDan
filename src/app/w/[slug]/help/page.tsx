import Link from "next/link";
import { CircleHelp, Inbox, MessageSquareReply } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { BODY_MAX, canManageTopics, linkedLearners, listMyRequests, listTopicChoices, SUBJECT_MAX } from "@/server/services/help";
import { fmtDateTime } from "../attendance/format";
import { firstParam } from "../classes/labels";
import { hrefWith, Pagination } from "../students/people-ui";
import { AskForm } from "./ask-form";
import { EmergencyNote, HelpModuleOff, HelpStatusBadge, HelpTabs, RequestFlags } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("help.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Everyone in the workspace: ask for help and follow your own requests. */
export default async function HelpPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "help")) return <HelpModuleOff t={t} />;
  const locale = await getLocale();
  const base = `/w/${slug}/help`;
  const [topics, learners, mine] = await Promise.all([listTopicChoices(ctx), linkedLearners(ctx), listMyRequests(ctx, { page: Number(firstParam(sp.page)) })]);
  return (
    <>
      <PageHeader title={t("help.title")} description={t("help.intro")} />
      <HelpTabs ctx={ctx} current="mine" t={t} />
      <div className="space-y-5">
        <EmergencyNote t={t} />
        <Card aria-labelledby="ask-title">
          <CardHeader id="ask-title" title={t("help.ask.title")} />
          {topics.length ? (
            <div className="p-4 sm:p-5">
              <AskForm slug={slug} topics={topics} learners={learners} limits={{ subject: SUBJECT_MAX, body: BODY_MAX }} />
            </div>
          ) : (
            <EmptyState
              icon={CircleHelp}
              title={t("help.ask.noTopics")}
              body={t("help.ask.noTopicsBody")}
              actions={canManageTopics(ctx) ? <LinkButton href={`${base}/topics`}>{t("help.ask.addTopics")}</LinkButton> : undefined}
            />
          )}
        </Card>
        <Card aria-labelledby="mine-title">
          <CardHeader id="mine-title" title={t("help.mine.title")} />
          {mine.rows.length ? (
            <ul className="divide-y divide-line">
              {mine.rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/${r.id}`} className="block px-4 py-3 hover:bg-surface sm:px-5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <HelpStatusBadge status={r.status} mine t={t} />
                      {r.answered && r.status !== "resolved" && (
                        <Badge tone="brand" icon={MessageSquareReply}>
                          {t("help.mine.answered")}
                        </Badge>
                      )}
                      <RequestFlags urgent={r.urgent} confidential={r.confidential} t={t} />
                    </span>
                    <span className="mt-1 block break-words font-medium text-ink">{r.subject}</span>
                    <span className="mt-0.5 block break-words text-xs text-ink-muted">
                      {r.number} · {r.topic_name} · {t("help.mine.last", { time: fmtDateTime(locale, r.last_at, ctx.institution.timezone) })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Inbox} title={t("help.mine.empty")} body={t("help.mine.emptyBody")} />
          )}
          <Pagination page={mine.page} pageSize={mine.pageSize} total={mine.total} t={t} href={(p) => hrefWith(base, { page: p > 1 ? p : "" })} />
        </Card>
      </div>
    </>
  );
}
