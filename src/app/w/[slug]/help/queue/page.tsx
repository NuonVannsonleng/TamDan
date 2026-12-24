import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheckBig, MessageCircleQuestion, SearchX } from "lucide-react";
import { Alert, Badge, buttonClass, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { canSeeQueue, HELP_STATUSES, listQueue } from "@/server/services/help";
import { fmtDateTime } from "../../attendance/format";
import { firstParam } from "../../classes/labels";
import { fieldCls, hrefWith, Pagination } from "../../students/people-ui";
import { HelpModuleOff, HelpStatusBadge, HelpTabs, RequestFlags } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("help.queue.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Requests the viewer answers: open first, urgent first, then oldest. */
export default async function QueuePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "help")) return <HelpModuleOff t={t} />;
  if (!canSeeQueue(ctx)) notFound();
  const locale = await getLocale();
  const base = `/w/${slug}/help`;
  const f = { topic: firstParam(sp.topic) ?? "", status: firstParam(sp.status) ?? "", who: firstParam(sp.who) ?? "", q: (firstParam(sp.q) ?? "").slice(0, 80) };
  const list = await listQueue(ctx, { topicId: f.topic, status: f.status, who: f.who, q: f.q, page: Number(firstParam(sp.page)) });
  const filtered = !!(f.topic || f.status || f.who || f.q);
  const label = "mb-1 block text-sm font-medium text-ink";
  return (
    <>
      <PageHeader title={t("help.queue.title")} description={t("help.queue.intro")} />
      <HelpTabs ctx={ctx} current="queue" t={t} />
      {firstParam(sp.moved) === "1" && (
        <Alert tone="success" className="mb-4">
          {t("help.request.movedAway")}
        </Alert>
      )}
      <form method="get" action={`${base}/queue`} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end">
        <div className="min-w-0">
          <label htmlFor="hq-q" className={label}>
            {t("help.queue.search")}
          </label>
          <input id="hq-q" type="search" name="q" defaultValue={f.q} maxLength={80} className={fieldCls} />
        </div>
        <div className="min-w-0">
          <label htmlFor="hq-topic" className={label}>
            {t("help.queue.topic")}
          </label>
          <select id="hq-topic" name="topic" defaultValue={f.topic} className={fieldCls}>
            <option value="">{t("help.queue.allTopics")}</option>
            {list.topics.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="hq-status" className={label}>
            {t("help.queue.status")}
          </label>
          <select id="hq-status" name="status" defaultValue={f.status} className={fieldCls}>
            <option value="">{t("help.queue.notResolved")}</option>
            {HELP_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`help.status.${s}`)}
              </option>
            ))}
            <option value="all">{t("help.queue.allStatuses")}</option>
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="hq-who" className={label}>
            {t("help.queue.who")}
          </label>
          <select id="hq-who" name="who" defaultValue={f.who} className={fieldCls}>
            <option value="">{t("help.queue.anyone")}</option>
            <option value="mine">{t("help.queue.whoMine")}</option>
            <option value="unassigned">{t("help.queue.whoUnassigned")}</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={buttonClass("secondary")}>
            {t("common.filter")}
          </button>
          {filtered && (
            <LinkButton href={`${base}/queue`} variant="ghost">
              {t("common.clearFilters")}
            </LinkButton>
          )}
        </div>
      </form>
      <Card>
        {list.rows.length ? (
          <>
            <p className="border-b border-line px-4 py-2 text-sm text-ink-muted sm:px-5">{t(list.total === 1 ? "help.queue.countOne" : "help.queue.count", { n: list.total })}</p>
            <ul className="divide-y divide-line">
              {list.rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/${r.id}`} className="block px-4 py-3 hover:bg-surface sm:px-5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <HelpStatusBadge status={r.status} t={t} />
                      <RequestFlags urgent={r.urgent} confidential={r.confidential} t={t} />
                      {r.needs_answer && r.status !== "resolved" && (
                        <Badge tone="brand" icon={MessageCircleQuestion}>
                          {t("help.queue.needsAnswer")}
                        </Badge>
                      )}
                    </span>
                    <span className="mt-1 block break-words font-medium text-ink">{r.subject}</span>
                    <span className="mt-0.5 block break-words text-xs text-ink-muted">
                      {[
                        r.number,
                        r.topic_name,
                        t("help.queue.from", { name: r.requester_name }),
                        t("help.queue.sent", { time: fmtDateTime(locale, r.created_at, ctx.institution.timezone) }),
                        r.assignee_name ? t("help.queue.assigned", { name: r.assignee_name }) : t("help.queue.unassigned"),
                      ].join(" · ")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : filtered ? (
          <EmptyState icon={SearchX} title={t("help.queue.emptyFiltered")} body={t("help.queue.emptyFilteredBody")} />
        ) : (
          <EmptyState icon={CircleCheckBig} title={t("help.queue.empty")} body={t("help.queue.emptyBody")} />
        )}
        <Pagination page={list.page} pageSize={list.pageSize} total={list.total} t={t} href={(p) => hrefWith(`${base}/queue`, { ...f, page: p > 1 ? p : "" })} />
      </Card>
    </>
  );
}
