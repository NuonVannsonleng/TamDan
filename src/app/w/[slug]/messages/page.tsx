import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, Bell, MailPlus, Plus } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listBatches } from "@/server/services/messaging";
import { fmtDateTime } from "../attendance/format";
import { firstParam } from "../classes/labels";
import { hrefWith, Pagination, Tabs } from "../students/people-ui";
import { RetryButton } from "./buttons";
import { batchTitle, ChannelName, CountBadges, MessagingOff, SimulatedNote } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("messaging.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Everything sent, failures first. */
export default async function MessagesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "messaging")) return <MessagingOff title={t("messaging.title")} t={t} />;
  if (!can(ctx, "messaging.manage")) notFound();
  const locale = await getLocale();
  const base = `/w/${slug}/messages`;
  const kindParam = firstParam(sp.kind);
  const kind = kindParam === "broadcast" || kindParam === "notice" ? kindParam : "";
  const list = await listBatches(ctx, { kind, page: Number(firstParam(sp.page)) });
  const compose = (
    <LinkButton href={`${base}/new`}>
      <Plus aria-hidden className="h-4 w-4" />
      {t("messaging.list.new")}
    </LinkButton>
  );
  return (
    <>
      <PageHeader title={t("messaging.title")} description={t("messaging.intro")} actions={compose} />
      <SimulatedNote t={t} demo={ctx.institution.is_demo} />
      {list.helpNotices && (
        <Alert tone="warning" className="mb-5">
          {(["failed", "uncertain"] as const)
            .filter((w) => list.helpNotices![w] > 0)
            .map((w) => (
              <div key={w} className="mb-2 flex flex-wrap items-center gap-3">
                <p className="font-semibold">{t(`messaging.helpNotices.${w}`, { n: list.helpNotices![w] })}</p>
                <RetryButton slug={slug} target={{}} which={w} label={t("messaging.batch.retry")} confirm={w === "uncertain" ? t("messaging.batch.duplicateConfirm") : undefined} />
              </div>
            ))}
          <p>{t("messaging.helpNotices.why")}</p>
        </Alert>
      )}
      <Tabs
        label={t("messaging.kind.label")}
        current={kind}
        tabs={["", "broadcast", "notice"].map((k) => ({ key: k, label: t(`messaging.kind.${k || "all"}`), href: hrefWith(base, { kind: k }) }))}
      />
      <Card aria-labelledby="sent-title">
        <CardHeader id="sent-title" title={t("messaging.list.listTitle")} description={t("messaging.list.listIntro")} />
        {list.rows.length ? (
          <ul className="divide-y divide-line">
            {list.rows.map((b) => (
              <li key={b.id} className="px-4 py-3 sm:px-5">
                <Link href={`${base}/${b.id}`} className="inline-flex min-h-11 items-center break-words font-medium text-ink underline-offset-2 hover:text-brand-700 hover:underline">
                  {batchTitle(t, b)}
                </Link>
                <div className="mb-2 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                  <span>
                    <time dateTime={new Date(b.created_at).toISOString()}>{fmtDateTime(locale, b.created_at, ctx.institution.timezone)}</time>
                    {b.author && ` · ${t("messaging.list.by", { name: b.author })}`}
                  </span>
                  {b.channels.map((c) => (
                    <ChannelName key={c} channel={c} t={t} />
                  ))}
                  {b.kind === "notice" && (
                    <Badge icon={Bell} tone="neutral">
                      {t("messaging.list.notice")}
                    </Badge>
                  )}
                  {b.cancelled_at && (
                    <Badge icon={Ban} tone="neutral">
                      {t("messaging.list.cancelled")}
                    </Badge>
                  )}
                </div>
                <CountBadges counts={b} t={t} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={kind === "notice" ? Bell : MailPlus}
            title={t(kind === "notice" ? "messaging.list.emptyNotice" : "messaging.list.empty")}
            body={t(kind === "notice" ? "messaging.list.emptyNoticeBody" : "messaging.list.emptyBody")}
            actions={kind === "notice" ? undefined : compose}
          />
        )}
        <Pagination page={list.page} pageSize={list.pageSize} total={list.total} t={t} href={(p) => hrefWith(base, { kind, page: p > 1 ? p : "" })} />
      </Card>
    </>
  );
}
