import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Users } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, PageHeader, Stat, buttonClass, cx } from "@/components/ui";
import { ActionButton, inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listParticipants, PARTICIPANT_FILTERS } from "@/server/services/events";
import { cancelRegistrationAction } from "../../actions";
import { AddParticipant, AttendanceEditor } from "../../client";
import { loadEvent } from "../../load";
import { EventsOff, Pager, RegistrationBadge, firstParam, whenText, type SP } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("events.participants.title") };
}

export default async function ParticipantsPage({ params, searchParams }: { params: Promise<{ slug: string; eventId: string }>; searchParams: SP }) {
  const { slug, eventId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "events")) return <EventsOff t={t} />;
  if (!can(ctx, "events.manage")) notFound();
  const e = await loadEvent(ctx, eventId);
  if (!e.manage || e.status === "draft") notFound();

  const base = `/w/${slug}/events/${e.id}/participants`;
  const filter = PARTICIPANT_FILTERS.find((f) => f === firstParam(sp.filter)) ?? "registered";
  const q = firstParam(sp.q).slice(0, 80);
  const list = await listParticipants(ctx, e.id, { filter, q, page: Number(firstParam(sp.page)) || 1 });
  const href = (over: Record<string, string>) => `${base}?${new URLSearchParams(Object.entries({ filter, q, ...over }).filter(([, v]) => v !== ""))}`;
  const c = e.manage.counts;
  const live = e.status === "published";
  const markable = live && ctx.today >= e.start_date && (filter === "registered" || filter === "unrecorded");
  const cancellable = live && !e.started && filter !== "cancelled";

  return (
    <>
      <PageHeader
        title={t(e.started ? "events.participants.titleAttendance" : "events.participants.title")}
        description={`${e.title} · ${whenText(e, locale)}`}
        back={{ href: `/w/${slug}/events/${e.id}`, label: t("events.backToEvent") }}
        actions={
          <a href={`/api/w/${slug}/events/${e.id}/participants`} download className={buttonClass("secondary")}>
            <Download aria-hidden className="h-4 w-4" />
            {t("events.participants.export")}
          </a>
        }
      />
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t("events.reg.registered")} value={e.capacity === null ? c.registered : `${c.registered} / ${e.capacity}`} />
          <Stat label={t("events.reg.waitlisted")} value={c.waitlisted} />
          <Stat label={t("events.attendance.came")} value={c.came} />
          <Stat label={t("events.attendance.unrecorded")} value={c.unrecorded} />
        </div>
        {live && !e.over && e.registration === "open" && (
          <Card>
            <CardHeader title={t("events.participants.add")} description={t(e.started ? "events.participants.addDoor" : "events.participants.addHint")} />
            <div className="p-4 sm:p-5">
              <AddParticipant slug={slug} eventId={e.id} />
            </div>
          </Card>
        )}
        <Card>
          <CardHeader title={t("events.participants.list")} description={t("events.participants.privacy")} />
          <form method="get" role="search" action={base} className="flex flex-wrap items-end gap-2 border-b border-line p-4 sm:px-5">
            <input type="hidden" name="filter" value={filter} />
            <div className="min-w-0 flex-1 basis-56">
              <label htmlFor="pt-q" className="mb-1 block text-sm font-medium text-ink">
                {t("events.participants.search")}
              </label>
              <input id="pt-q" name="q" type="search" defaultValue={q} maxLength={80} className={inputClass} />
            </div>
            <button type="submit" className={buttonClass("secondary")}>
              {t("common.search")}
            </button>
            {q && (
              <Link href={href({ q: "" })} className={buttonClass("ghost")}>
                {t("common.clearFilters")}
              </Link>
            )}
          </form>
          <nav aria-label={t("common.filter")} className="flex flex-wrap gap-2 border-b border-line px-4 py-3 sm:px-5">
            {PARTICIPANT_FILTERS.map((f) => (
              <Link
                key={f}
                href={href({ filter: f })}
                aria-current={filter === f ? "page" : undefined}
                className={cx(
                  "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
                  filter === f ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
                )}
              >
                {t(f === "unrecorded" ? "events.attendance.unrecorded" : `events.reg.${f}`)}
              </Link>
            ))}
          </nav>
          {live && filter === "registered" && ctx.today < e.start_date && (
            <Alert tone="info" className="m-4">
              {t("events.attendance.notYet")}
            </Alert>
          )}
          {list.rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t(q ? "events.participants.noMatch" : `events.participants.empty.${filter}`)}
              body={filter === "registered" && !q ? t("events.participants.emptyBody") : undefined}
            />
          ) : markable ? (
            <AttendanceEditor
              key={`${filter}|${q}|${list.page}|${list.rows.map((r) => `${r.id}:${r.attended}`).join()}`}
              slug={slug}
              eventId={e.id}
              rows={list.rows.map((r) => ({ id: r.id, name: r.display_name, sub: [r.local_name, r.number, r.detail].filter(Boolean).join(" · "), attended: r.attended }))}
            />
          ) : (
            <ul className="divide-y divide-line">
              {list.rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-ink">
                      {r.position !== null && <span className="tabular-nums">{r.position}. </span>}
                      {r.display_name}
                    </p>
                    <p className="break-words text-xs text-ink-muted">{[r.local_name, r.number, r.detail].filter(Boolean).join(" · ")}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <RegistrationBadge status={r.status} t={t} />
                    {cancellable && (
                      <ActionButton
                        action={cancelRegistrationAction}
                        variant="ghost"
                        size="md"
                        confirm={t("events.participants.cancelConfirm", { name: r.display_name })}
                        hidden={{ slug, eventId: e.id, registrationId: r.id }}
                      >
                        {t("events.reg.cancel")}
                        <span className="sr-only">: {r.display_name}</span>
                      </ActionButton>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Pager page={list.page} pages={list.pages} total={list.total} href={(p) => href({ page: String(p) })} t={t} />
        </Card>
      </div>
    </>
  );
}
