import { notFound } from "next/navigation";
import { CalendarX2 } from "lucide-react";
import { Alert, Card, CardHeader, DefList, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ActionButton, ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getLeaveRequest, type LeaveDetail } from "@/server/services/leave";
import { hhmm } from "@/lib/dates";
import { fmtDateTime, fmtWeekdayDate } from "../../../attendance/format";
import { CoverSessionRow } from "../../../cover/session-row";
import { LeaveModuleOff, LeaveStatusBadge, UncoveredBadge, dayCount, leaveDates, uncoveredText } from "../../parts";
import { cancelLeaveAction, decideLeaveAction, withdrawLeaveAction } from "../../actions";

export async function generateMetadata() {
  return { title: (await getT())("leave.detail.request") };
}

/** One request, for the person themselves or for HR: facts, classes, decision and history. */
export default async function LeaveRequestPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.detail.request")} t={t} />;
  let r: LeaveDetail;
  try {
    r = await getLeaveRequest(ctx, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const base = `/w/${slug}`;
  const tz = ctx.institution.timezone;
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="requestId" value={r.id} />
      <input type="hidden" name="version" value={r.version} />
    </>
  );
  const upcoming = r.sessions.filter((s) => s.needs_cover).length;
  const canCover = can(ctx, "cover.manage") && r.status === "approved" && !r.is_own;

  return (
    <>
      <PageHeader
        back={r.is_own ? { href: `${base}/leave`, label: t("leave.title") } : { href: `${base}/leave/requests`, label: t("leave.queue.title") }}
        title={r.is_own ? t("leave.detail.titleOwn") : t("leave.detail.title", { name: r.person_name })}
        actions={
          <>
            {r.status === "approved" && r.sessions.length > 0 && <UncoveredBadge n={r.uncovered} t={t} />}
            <LeaveStatusBadge status={r.status} t={t} />
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader title={t("leave.detail.request")} />
            <div className="p-4 sm:p-5">
              <DefList
                items={[
                  [t("leave.detail.dates"), leaveDates(t, locale, r)],
                  [t("leave.detail.days"), dayCount(t, r.days)],
                  [t("leave.detail.type"), `${r.type_name} · ${t(r.is_paid ? "leave.paid" : "leave.unpaid")}`],
                  [
                    t("leave.detail.remaining"),
                    r.balance ? (r.balance.remaining === null ? t("leave.balance.noLimit") : `${dayCount(t, r.balance.remaining)} (${t("leave.detail.remainingHint")})`) : "—",
                  ],
                  [t("leave.detail.reason"), r.reason ?? t("leave.detail.noReason")],
                  [t("leave.detail.submitted"), r.recorded ? t("leave.detail.recordedBy", { name: r.submitted_by_name }) : r.submitted_by_name],
                ]}
              />
            </div>
          </Card>

          {(r.status === "pending" || r.status === "approved") && (
            <Card>
              <CardHeader title={t("leave.detail.classes")} description={t("leave.detail.classesHint")} />
              {r.sessions.length === 0 ? (
                <EmptyState icon={CalendarX2} title={t("leave.detail.classesNone")} />
              ) : (
                <ul className="divide-y divide-line">
                  {r.sessions.map((s) => (
                    <CoverSessionRow
                      key={s.session_id}
                      s={s}
                      t={t}
                      locale={locale}
                      showAbsence={false}
                      actions={
                        canCover && s.can_assign ? (
                          <LinkButton href={`${base}/cover/${s.session_id}?teacher=${s.absent_person_id}`} variant="secondary" className="w-full sm:w-auto">
                            {t(s.cover ? "leave.detail.change" : "leave.detail.arrange")}
                          </LinkButton>
                        ) : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>

        <div className="space-y-4">
          {r.is_own && r.status === "pending" && can(ctx, "leave.manage") && <Alert tone="info">{t("leave.detail.ownDecision")}</Alert>}
          {r.can.decide && (
            <Card>
              <CardHeader title={t("leave.detail.decide")} />
              <div className="space-y-5 p-4 sm:p-5">
                {r.covering.length > 0 && (
                  <Alert tone="warning" title={t("leave.detail.covering")}>
                    <p>{t("leave.detail.coveringBody")}</p>
                    <ul className="mt-1 list-disc pl-4">
                      {r.covering.map((c, i) => (
                        <li key={i}>
                          {c.section_name}, {fmtWeekdayDate(locale, c.date)} {hhmm(c.start_time)}–{hhmm(c.end_time)}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                )}
                <ActionForm action={decideLeaveAction} className="space-y-3">
                  {hidden}
                  <input type="hidden" name="decision" value="approve" />
                  {upcoming > 0 && <p className="text-sm text-ink-muted">{t("leave.detail.approveUncovered", { count: uncoveredText(t, upcoming) })}</p>}
                  <TextareaField name="note" label={t("leave.detail.approveNote")} maxLength={500} rows={2} />
                  <SubmitButton className="w-full sm:w-auto">{t("leave.detail.approve")}</SubmitButton>
                </ActionForm>
                <ActionForm action={decideLeaveAction} className="space-y-3 border-t border-line pt-5">
                  {hidden}
                  <input type="hidden" name="decision" value="decline" />
                  <TextareaField name="note" label={t("leave.detail.declineNote")} hint={t("leave.detail.declineHint")} required maxLength={500} rows={2} />
                  <SubmitButton variant="danger" className="w-full sm:w-auto">
                    {t("leave.detail.decline")}
                  </SubmitButton>
                </ActionForm>
              </div>
            </Card>
          )}
          {r.can.withdraw && (
            <Card>
              <div className="p-4 sm:p-5">
                <ActionButton action={withdrawLeaveAction} size="md" confirm={t("leave.detail.withdrawConfirm")} hidden={{ slug, requestId: r.id, version: String(r.version) }}>
                  {t("leave.detail.withdraw")}
                </ActionButton>
              </div>
            </Card>
          )}
          {r.can.cancel && (
            <Card>
              <CardHeader title={t("leave.detail.cancel")} description={t("leave.detail.cancelIntro")} />
              <ActionForm action={cancelLeaveAction} confirm={t("leave.detail.cancelConfirm")} className="space-y-3 p-4 sm:p-5">
                {hidden}
                <TextareaField name="reason" label={t("leave.detail.cancelReason")} hint={t("leave.detail.cancelHint")} required maxLength={500} rows={2} />
                <SubmitButton variant="secondary" className="w-full sm:w-auto">
                  {t("leave.detail.cancel")}
                </SubmitButton>
              </ActionForm>
            </Card>
          )}
          <Card>
            <CardHeader title={t("leave.detail.history")} />
            <ol className="divide-y divide-line">
              {r.events.map((e) => (
                <li key={e.id} className="px-4 py-3 text-sm sm:px-5">
                  <p className="font-medium text-ink">{t(`leave.detail.step.${e.to_status}`)}</p>
                  {e.note && <p className="mt-0.5 break-words whitespace-pre-line text-ink">{e.note}</p>}
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {e.by_name} · <time dateTime={new Date(e.created_at).toISOString()}>{fmtDateTime(locale, e.created_at, tz)}</time>
                  </p>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
