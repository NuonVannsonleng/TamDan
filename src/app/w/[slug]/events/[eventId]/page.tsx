import { Ban, CalendarClock, MapPin, Pencil, UserRoundPlus, Users } from "lucide-react";
import { Alert, Card, CardHeader, DefList, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton, ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import type { EventDetail } from "@/server/services/events";
import type { TFn } from "@/lib/i18n";
import { fmtDate } from "../../attendance/format";
import { cancelEventAction, cancelRegistrationAction, publishEventAction, registerAction } from "../actions";
import { loadEvent } from "../load";
import { EventsOff, EventStatusBadge, PlacesBadge, RegistrationBadge, whenText } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("events.one") };
}

export default async function EventPage({ params }: { params: Promise<{ slug: string; eventId: string }> }) {
  const { slug, eventId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "events")) return <EventsOff t={t} />;
  const e = await loadEvent(ctx, eventId);
  const m = e.manage;
  const base = `/w/${slug}/events`;
  const place = [e.location, e.campus_name].filter(Boolean).join(" · ");
  const editable = !!m && (e.status === "draft" || (e.status === "published" && !e.over));

  return (
    <>
      <PageHeader
        title={<span className="break-words">{e.title}</span>}
        back={{ href: base, label: t("events.title") }}
        actions={
          m && (
            <>
              {e.registration === "open" && e.status !== "draft" && (
                <LinkButton href={`${base}/${e.id}/participants`}>
                  <Users aria-hidden className="h-4 w-4" />
                  {t(e.started ? "events.participants.titleAttendance" : "events.participants.title")}
                </LinkButton>
              )}
              {editable && (
                <LinkButton href={`${base}/${e.id}/edit`} variant="secondary">
                  <Pencil aria-hidden className="h-4 w-4" />
                  {t("common.edit")}
                </LinkButton>
              )}
            </>
          )
        }
      />
      <div className="space-y-5">
        {e.status === "cancelled" && (
          <Alert tone="error" role="status" title={t("events.cancelled.title")}>
            <span className="whitespace-pre-line break-words">{e.cancel_reason}</span>
          </Alert>
        )}

        <Card className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap gap-1.5">
            {(m || e.status === "cancelled" || e.over) && <EventStatusBadge e={e} today={ctx.today} t={t} />}
            {!e.started && <PlacesBadge e={e} t={t} />}
          </div>
          <p className="flex items-start gap-2 text-ink">
            <CalendarClock aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />
            <span>
              <span className="sr-only">{t("events.when")}: </span>
              {whenText(e, locale, "long")}
              {e.start_time && <span className="block text-xs text-ink-muted">{t("events.timeZone", { zone: ctx.institution.timezone })}</span>}
            </span>
          </p>
          {place && (
            <p className="flex items-start gap-2 text-ink">
              <MapPin aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 break-words">
                <span className="sr-only">{t("events.where")}: </span>
                {place}
              </span>
            </p>
          )}
          {e.description && <p className="max-w-3xl whitespace-pre-line break-words text-ink">{e.description}</p>}
        </Card>

        {e.registration === "open" && e.status !== "draft" && (e.people.length > 0 || !m) && (
          <RegistrationCard e={e} slug={slug} t={t} closes={e.registration_closes_on ? fmtDate(locale, e.registration_closes_on) : null} />
        )}

        {m && (
          <Card>
            <CardHeader title={t("events.manage.title")} description={t("events.manage.intro")} />
            <div className="space-y-5 p-4 sm:p-5">
              <DefList
                items={[
                  [t("events.manage.audience"), audienceText(m.audienceLabels, t)],
                  [t("events.manage.reach"), t("events.audience.count", { count: m.recipients })],
                  ...(e.registration === "open"
                    ? ([
                        [t("events.reg.registered"), e.capacity === null ? String(m.counts.registered) : t("events.manage.ofCapacity", { n: m.counts.registered, capacity: e.capacity })],
                        [t("events.reg.waitlisted"), String(m.counts.waitlisted)],
                      ] as [string, string][])
                    : []),
                ]}
              />
              {e.status === "draft" &&
                (e.over ? (
                  <Alert tone="warning">{t("events.error.publishPast")}</Alert>
                ) : (
                  <ActionForm action={publishEventAction} confirm={t("events.publish.confirm", { count: m.recipients })} className="space-y-3">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="eventId" value={e.id} />
                    <input type="hidden" name="version" value={m.version} />
                    {m.recipients === 0 && <Alert tone="warning">{t("events.publish.nobody")}</Alert>}
                    <p className="text-sm text-ink-muted">{t("events.publish.hint")}</p>
                    <SubmitButton>{t("events.publish.action")}</SubmitButton>
                  </ActionForm>
                ))}
              {editable && (
                <details className="rounded-lg border border-line">
                  <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2 text-sm font-medium text-danger">
                    <Ban aria-hidden className="h-4 w-4" />
                    {t(e.status === "draft" ? "events.cancel.draft" : "events.cancel.action")}
                  </summary>
                  <ActionForm action={cancelEventAction} className="space-y-3 border-t border-line p-4">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="eventId" value={e.id} />
                    <TextareaField
                      name="reason"
                      label={t("events.cancel.reason")}
                      hint={t(e.status === "draft" ? "events.cancel.draftHint" : e.registration === "open" ? "events.cancel.hintRegistered" : "events.cancel.hint")}
                      required
                      maxLength={500}
                    />
                    <SubmitButton variant="danger">{t(e.status === "draft" ? "events.cancel.draft" : "events.cancel.action")}</SubmitButton>
                  </ActionForm>
                </details>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

function audienceText(l: NonNullable<EventDetail["manage"]>["audienceLabels"], t: TFn) {
  const where = l.sections.length
    ? t("comms.ann.audienceSections", { names: l.sections.join(", ") })
    : l.campuses.length
      ? t("comms.ann.audienceCampuses", { names: l.campuses.join(", ") })
      : t("comms.ann.audienceAll");
  return `${where} · ${l.roles.length ? t("comms.ann.audienceRoles", { names: l.roles.map((r) => t(`role.${r}`)).join(", ") }) : t("comms.ann.allRoles")}`;
}

/** The person's own registration, or their linked learners'. Shows free places, never other people. */
function RegistrationCard({ e, slug, t, closes }: { e: EventDetail; slug: string; t: TFn; closes: string | null }) {
  const state = e.status === "cancelled" ? "cancelled" : e.over ? "over" : e.started ? "started" : !e.registration_open ? "closed" : null;
  return (
    <Card>
      <CardHeader title={t("events.reg.title")} description={state ? t(`events.reg.state.${state}`) : closes ? t("events.reg.closes", { date: closes }) : t("events.reg.untilStart")} />
      {e.people.length === 0 ? (
        <p className="p-4 text-sm text-ink-muted sm:p-5">{t("events.reg.noOne")}</p>
      ) : (
        <ul className="divide-y divide-line">
          {e.people.map((p) => (
            <li key={p.person_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <p className="break-words font-medium text-ink">{p.self ? t("events.reg.you") : p.name}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                  {p.status ? <RegistrationBadge status={p.status} t={t} /> : t("events.reg.none")}
                  {p.position !== null && t("events.reg.position", { n: p.position })}
                </p>
              </div>
              {p.can_register && (
                <ActionButton action={registerAction} variant="primary" size="md" hidden={{ slug, eventId: e.id, personId: p.person_id }}>
                  <UserRoundPlus aria-hidden className="h-4 w-4" />
                  {t(e.free_places === 0 ? "events.reg.joinWaiting" : "events.reg.register")}
                  {!p.self && <span className="sr-only">: {p.name}</span>}
                </ActionButton>
              )}
              {p.can_cancel && (
                <ActionButton
                  action={cancelRegistrationAction}
                  size="md"
                  confirm={t(p.status === "waitlisted" ? "events.reg.leaveConfirm" : "events.reg.cancelConfirm")}
                  hidden={{ slug, eventId: e.id, personId: p.person_id }}
                >
                  {t(p.status === "waitlisted" ? "events.reg.leave" : "events.reg.cancel")}
                  {!p.self && <span className="sr-only">: {p.name}</span>}
                </ActionButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line px-4 py-3 text-xs text-ink-muted sm:px-5">{t("events.reg.privacy")}</p>
    </Card>
  );
}
