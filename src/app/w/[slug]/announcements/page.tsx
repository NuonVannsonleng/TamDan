import { Eye, Heart, Image as ImageIcon, Lock, Megaphone, ShieldOff, Trash2, Undo2, Users } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT, getLocale } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listPublished, type PublishedAnnouncement } from "@/server/services/announcements";
import { sendsNotice } from "@/server/services/auto-notices";
import { listCampuses } from "@/server/services/campuses";
import { listSections } from "@/server/services/academics";
import { ROLES } from "@/lib/permissions";
import { intlLocale, type TFn } from "@/lib/i18n";
import { ActionButton } from "@/components/form";
import { removePostAction } from "../feed/actions";
import { ComposeAnnouncement } from "./client";

export const metadata = { title: "Announcements" };

export default async function AnnouncementsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "announcements") || !can(ctx, "announcements.publish")) {
    return (
      <>
        <PageHeader title={t("comms.ann.title")} />
        <Card>
          <EmptyState
            icon={ShieldOff}
            title={moduleEnabled(ctx, "announcements") ? t("comms.ann.noPermission") : t("comms.ann.moduleOff")}
            body={t("comms.ann.noPermissionBody")}
            actions={<LinkButton href={`/w/${slug}/inbox`}>{t("comms.ann.openInbox")}</LinkButton>}
          />
        </Card>
      </>
    );
  }
  const fmt = new Intl.DateTimeFormat(intlLocale(await getLocale()), { dateStyle: "medium", timeStyle: "short", timeZone: ctx.institution.timezone });
  const scope = ctx.scope.get("announcements.publish") ?? null;
  const [published, allCampuses, sections] = await Promise.all([
    listPublished(ctx),
    listCampuses(ctx),
    can(ctx, "academics.view") ? listSections(ctx) : Promise.resolve([]),
  ]);
  // Offer only what the publisher may address; the server re-checks on preview and publish.
  const campuses = scope === null ? allCampuses : allCampuses.filter((c) => scope.includes(c.id));
  const sectionOptions = sections
    .filter((s) => scope === null || scope.includes(s.campus_id))
    .map((s) => ({ id: s.id, name: s.name, detail: [s.course_name, campuses.length > 1 ? s.campus_name : null].filter(Boolean).join(" · ") || undefined }));
  return (
    <>
      <PageHeader title={t("comms.ann.title")} description={t("comms.ann.intro")} />
      <div className="space-y-5">
        <Card>
          <CardHeader title={t("comms.ann.compose")} description={t("comms.ann.composeIntro")} />
          <div className="space-y-4 p-4 sm:p-5">
            {sendsNotice(ctx, "news") && <p className="text-sm text-ink-muted">{t("messaging.autoSettings.newsNote")}</p>}
            <ComposeAnnouncement
              slug={slug}
              campuses={campuses.map((c) => ({ id: c.id, name: c.name }))}
              sections={sectionOptions}
              roles={[...ROLES]}
            />
          </div>
        </Card>
        <Card aria-labelledby="published-title">
          <CardHeader id="published-title" title={t("comms.ann.listTitle")} description={t("comms.ann.privacyNote")} />
          {published.length === 0 ? (
            <EmptyState icon={Megaphone} title={t("comms.ann.listEmpty")} body={t("comms.ann.listEmptyBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {published.map((a) => (
                <li key={a.id} className="px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-words font-medium text-ink">{a.title}</h3>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        <time dateTime={new Date(a.published_at).toISOString()}>{fmt.format(new Date(a.published_at))}</time>
                        {a.author && <> · {t("comms.ann.by", { name: a.author })}</>}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="navy" icon={Users}>
                        {t("comms.ann.recipientCount", { count: a.recipient_count })}
                      </Badge>
                      {a.withdrawn_at ? (
                        <Badge tone="warn" icon={Undo2}>
                          {t("feed.removedOn", { date: fmt.format(new Date(a.withdrawn_at)) })}
                        </Badge>
                      ) : (
                        <>
                          <Badge tone={a.recipient_count > 0 && a.read_count === a.recipient_count ? "ok" : "neutral"} icon={Eye}>
                            {t("comms.ann.readCount", { read: a.read_count, total: a.recipient_count })}
                          </Badge>
                          {a.heart_count > 0 && <Badge icon={Heart}>{a.heart_count === 1 ? t("feed.heartOne") : t("feed.heartCount", { count: a.heart_count })}</Badge>}
                          {a.photo_count > 0 && <Badge icon={ImageIcon}>{a.photo_count === 1 ? t("feed.withPhoto") : t("feed.withPhotos", { count: a.photo_count })}</Badge>}
                          {a.can_remove && (
                            <ActionButton always action={removePostAction} hidden={{ slug, postId: a.id }} variant="ghost" confirm={t("feed.removeConfirm")} successMessage={t("feed.removed")}>
                              <Trash2 aria-hidden className="h-4 w-4" />
                              {t("feed.remove")}
                              <span className="sr-only">: {a.title}</span>
                            </ActionButton>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted">
                    {audienceSummary(a, t).map((line, i) => (
                      <li key={i} className="break-words">
                        {line}
                      </li>
                    ))}
                  </ul>
                  <details className="mt-2">
                    <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">{t("comms.ann.showMessage")}</summary>
                    <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-surface p-3 text-sm text-ink">{a.body}</p>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <p className="flex items-center gap-2 text-xs text-ink-muted">
          <Lock aria-hidden className="h-3.5 w-3.5" />
          {t("comms.inbox.privacy")}
        </p>
      </div>
    </>
  );
}

/** Group names only (campuses, classes, roles); recipients are never listed. */
function audienceSummary(a: PublishedAnnouncement, t: TFn): string[] {
  const l = a.audienceLabels;
  const lines: string[] = [];
  if (l.sections.length) lines.push(t("comms.ann.audienceSections", { names: l.sections.join(", ") }));
  else if (l.campuses.length) lines.push(t("comms.ann.audienceCampuses", { names: l.campuses.join(", ") }));
  else lines.push(t("comms.ann.audienceAll"));
  lines.push(l.roles.length ? t("comms.ann.audienceRoles", { names: l.roles.map((r) => t(`role.${r}`)).join(", ") }) : t("comms.ann.allRoles"));
  return lines;
}
