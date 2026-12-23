import { CheckCheck, Inbox, Lock } from "lucide-react";
import { Badge, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT, getLocale } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listInbox } from "@/server/services/announcements";
import { intlLocale } from "@/lib/i18n";
import { InboxList } from "./client";
import { markAllReadAction } from "./actions";

export const metadata = { title: "Inbox" };

export default async function InboxPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const fmt = new Intl.DateTimeFormat(intlLocale(await getLocale()), { dateStyle: "medium", timeStyle: "short", timeZone: ctx.institution.timezone });
  const items = await listInbox(ctx, await getLocale());
  const unread = items.filter((i) => !i.read_at).length;
  const canPublish = moduleEnabled(ctx, "announcements") && can(ctx, "announcements.publish");
  return (
    <>
      <PageHeader
        title={t("comms.inbox.title")}
        description={t("comms.inbox.intro")}
        actions={
          unread > 0 ? (
            <ActionButton action={markAllReadAction} hidden={{ slug }} variant="secondary" size="md" successMessage={t("comms.inbox.markedAllRead")}>
              <CheckCheck aria-hidden className="h-4 w-4" />
              {t("comms.inbox.markAllRead")}
            </ActionButton>
          ) : undefined
        }
      />
      {items.length > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-muted" aria-live="polite">
          {unread > 0 ? (
            <Badge tone="brand" icon={Inbox}>
              {t("comms.inbox.unreadCount", { count: unread })}
            </Badge>
          ) : (
            <Badge tone="ok" icon={CheckCheck}>
              {t("comms.inbox.allRead")}
            </Badge>
          )}
        </p>
      )}
      <Card>
        {items.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={t("comms.inbox.empty")}
            body={t("comms.inbox.emptyBody")}
            actions={canPublish ? <LinkButton href={`/w/${slug}/announcements`}>{t("comms.inbox.emptyPublisher")}</LinkButton> : undefined}
          />
        ) : (
          <InboxList
            slug={slug}
            items={items.map((i) => ({
              id: i.id,
              title: i.title,
              body: i.body,
              author: i.author,
              href: i.link_path ? `/w/${slug}${i.link_path}` : null,
              publishedLabel: fmt.format(new Date(i.published_at)),
              publishedIso: new Date(i.published_at).toISOString(),
              read: !!i.read_at,
            }))}
          />
        )}
      </Card>
      <p className="mt-3 flex items-center gap-2 text-xs text-ink-muted">
        <Lock aria-hidden className="h-3.5 w-3.5" />
        {t("comms.inbox.privacy")}
      </p>
    </>
  );
}
