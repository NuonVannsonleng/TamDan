// One institution as the operator sees it: plan, counts and TamDan invoices. No people, no school records.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, CardHeader, DefList, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { EventList, fmtDay, InvoiceBadge, invoicePlanName, PlanStateBadge, rowName } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { allPlans, openCustomRequests, operatorAccount } from "@/server/services/platform-billing";
import { schoolProgress } from "@/server/services/pilot";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { declineCustomRequestAction, endComplimentaryAction, extendTrialAction, grantComplimentaryAction, refreshInstitutionAction, renewOnCurrentTermsAction, setStatusAction } from "../../actions";

export default async function OperatorInstitution({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const t = await getT();
  const lang = await getLocale();
  const locale = intlLocale(lang);
  let a: Awaited<ReturnType<typeof operatorAccount>>;
  try {
    a = await operatorAccount(user, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const [allOfThem, [request], progress] = await Promise.all([allPlans(user), openCustomRequests(user, id), schoolProgress(user, id)]);
  const plans = allOfThem.filter((x) => !x.institution_id || x.institution_id === id);
  const p = a.plan;
  const day = (iso: string | null) => (iso ? fmtDay(iso, locale) : t("subscription.openEnded"));
  const active = a.status === "active";
  const onTrial = p.kind === "trial";
  const complimentary = p.kind === "complimentary" && p.state === "active";
  const paid = p.kind === "paid" && p.state === "active";
  const reason = <TextField name="reason" label={t("subscription.reason")} required maxLength={300} />;
  return (
    <>
      <PageHeader
        back={{ href: "/platform", label: t("platform.institutions") }}
        title={a.name}
        description={`${a.slug} · ${t(`type.${a.type}`)}`}
        actions={
          <>
            <ActionButton action={refreshInstitutionAction} hidden={{ id }} successMessage={t("platform.refreshed")}>
              {t("platform.refresh")}
            </ActionButton>
            <ActionButton action={setStatusAction} hidden={{ id, status: active ? "suspended" : "active" }} confirm={active ? t("platform.suspendConfirm") : undefined}>
              {active ? t("platform.suspend") : t("platform.activate")}
            </ActionButton>
          </>
        }
      />
      <div className="space-y-5">
        <Card>
          <CardHeader
            title={invoicePlanName({ plan_name_en: p.nameEn, plan_name_km: p.nameKm }, lang) || t(`subscription.state.${p.kind ?? "read_only"}`)}
            actions={
              <>
                <PlanStateBadge plan={p} t={t} />
                {!active && <Badge tone="danger">{t("platform.status.suspended")}</Badge>}
              </>
            }
          />
          <div className="p-4 sm:p-5">
            <DefList
              items={[
                [t("platform.endsOn"), p.startsOn ? day(p.endsOn) : "—"],
                [t("platform.readOnlyFrom"), p.readOnlyFrom ? day(p.readOnlyFrom) : "—"],
                [t("subscription.activeStudents"), `${a.usage.students} / ${p.studentLimit ?? t("subscription.noLimit")}`],
                [t("subscription.campuses"), `${a.usage.campuses} / ${p.campusLimit ?? t("subscription.noLimit")}`],
                [t("platform.renews"), paid ? t(a.renews ? "common.yes" : "common.no") : "—"],
                [t("platform.nextPlan"), a.nextPlan ?? "—"],
              ]}
            />
          </div>
        </Card>

        <Card>
          <CardHeader title={t("platform.progress.title")} description={t("platform.progress.hint")} />
          <div className="space-y-5 p-4 sm:p-5">
            <DefList
              items={[
                [t("platform.progress.setup"), t(progress.setupDone ? "common.yes" : "common.no")],
                [t("platform.progress.active"), String(progress.activeMembers)],
                [t("platform.progress.waiting"), String(progress.waitingInvitations)],
                [t("platform.progress.feedback"), String(progress.feedback)],
                ...progress.members.map((m): [string, string] => [t(`role.${m.role}`), String(m.n)]),
              ]}
            />
          </div>
          <Table caption={t("platform.progress.weeks")}>
            <thead>
              <tr>
                <Th>{t("platform.progress.week")}</Th>
                <Th className="text-right">{t("platform.progress.classes")}</Th>
                <Th className="text-right">{t("platform.progress.registers")}</Th>
                <Th className="text-right">{t("nav.announcements")}</Th>
              </tr>
            </thead>
            <tbody>
              {progress.weeks.map((w) => (
                <tr key={w.starts}>
                  <Td className="whitespace-nowrap">{day(w.starts)}</Td>
                  <Td className="text-right tabular-nums">{w.classes}</Td>
                  <Td className="text-right tabular-nums">{w.registers}</Td>
                  <Td className="text-right tabular-nums">{w.news}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>

        <Card>
          <CardHeader title={t("subscription.invoices")} />
          {a.invoices.length === 0 ? (
            <p className="p-4 text-sm text-ink-muted sm:p-5">{t("subscription.noInvoices")}</p>
          ) : (
            <Table caption={t("subscription.invoices")}>
              <thead>
                <tr>
                  <Th>{t("subscription.invoice.number")}</Th>
                  <Th>{t("subscription.invoice.plan")}</Th>
                  <Th>{t("subscription.invoice.dueOn")}</Th>
                  <Th className="text-right">{t("subscription.invoice.amount")}</Th>
                  <Th>{t("common.status")}</Th>
                </tr>
              </thead>
              <tbody>
                {a.invoices.map((v) => (
                  <tr key={v.id}>
                    <Td>
                      <Link href={`/platform/invoices/${v.id}`} className="inline-flex min-h-8 items-center text-brand-700 underline">
                        {v.number}
                      </Link>
                    </Td>
                    <Td>{invoicePlanName(v, lang)}</Td>
                    <Td className="whitespace-nowrap">{day(v.due_on)}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{formatMoney(v.amount_minor, v.currency)}</Td>
                    <Td>
                      <InvoiceBadge invoice={v} today={p.today} t={t} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title={t("platform.periods")} description={t("platform.periodsHint")} />
          <Table caption={t("platform.periods")}>
            <thead>
              <tr>
                <Th>{t("platform.plan.one")}</Th>
                <Th>{t("platform.from")}</Th>
                <Th>{t("platform.until")}</Th>
                <Th className="text-right">{t("platform.priceAgreed")}</Th>
              </tr>
            </thead>
            <tbody>
              {a.periods.map((x) => (
                <tr key={x.id} className={x.revoked_at ? "text-ink-muted" : undefined}>
                  <Td>
                    {invoicePlanName(x, lang) || t(`subscription.state.${x.kind}`)} {x.revoked_at && <Badge>{t("platform.withdrawn")}</Badge>}
                  </Td>
                  <Td className="whitespace-nowrap">{day(x.starts_on)}</Td>
                  <Td className="whitespace-nowrap">{day(x.ends_on)}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{x.kind === "paid" ? `${formatMoney(x.price_minor, x.currency)} ${t(`subscription.per.${x.billing_interval}`)}` : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title={t("subscription.custom.title")} description={t("platform.custom.makeHint")} />
            <div className="space-y-4 p-4 text-sm sm:p-5">
              {request && (
                <div>
                  <p>{t("platform.custom.wants", { students: request.students, campuses: request.campuses, interval: t(`subscription.interval.${request.billing_interval}`) })}</p>
                  {request.note && <p className="mt-1 whitespace-pre-wrap break-words text-ink-muted">{request.note}</p>}
                </div>
              )}
              <LinkButton href={`/platform/plans/new?for=${id}`} variant={request ? "primary" : "secondary"}>
                {t("platform.custom.make")}
              </LinkButton>
              {request && (
                <ActionForm action={declineCustomRequestAction} successMessage={t("platform.saved")} className="space-y-4 border-t border-line pt-4">
                  <input type="hidden" name="requestId" value={request.id} />
                  <TextField name="reason" label={t("platform.custom.declineReason")} required maxLength={300} />
                  <SubmitButton variant="secondary">{t("platform.custom.decline")}</SubmitButton>
                </ActionForm>
              )}
            </div>
          </Card>
          {onTrial && (
            <Card>
              <CardHeader title={t("platform.extendTrial")} />
              <ActionForm action={extendTrialAction} successMessage={t("platform.saved")} resetOnSuccess className="space-y-4 p-4 sm:p-5">
                <input type="hidden" name="institutionId" value={id} />
                <TextField name="endsOn" type="date" label={t("platform.newEnd")} required min={p.today} />
                {reason}
                <SubmitButton>{t("platform.extendTrial")}</SubmitButton>
              </ActionForm>
            </Card>
          )}
          {complimentary && (
            <Card>
              <CardHeader title={t("platform.endComplimentary")} description={t("platform.endComplimentaryHint")} />
              <ActionForm action={endComplimentaryAction} successMessage={t("platform.saved")} className="space-y-4 p-4 sm:p-5">
                <input type="hidden" name="institutionId" value={id} />
                <TextField name="endsOn" type="date" label={t("platform.lastDay")} required min={p.today} />
                {reason}
                <SubmitButton variant="secondary">{t("platform.endComplimentary")}</SubmitButton>
              </ActionForm>
            </Card>
          )}
          {!paid && (
            <Card>
              <CardHeader title={t("platform.grant")} description={t("platform.grantHint")} />
              <ActionForm action={grantComplimentaryAction} successMessage={t("platform.saved")} className="space-y-4 p-4 sm:p-5">
                <input type="hidden" name="institutionId" value={id} />
                <SelectField name="planId" label={t("platform.limitsOf")} placeholder={t("subscription.everything")} options={plans.map((x) => ({ value: x.id, label: rowName(x, lang) }))} />
                <TextField name="endsOn" type="date" label={t("platform.lastDay")} hint={t("platform.openEndedHint")} min={p.today} />
                {reason}
                <SubmitButton variant="secondary">{t("platform.grant")}</SubmitButton>
              </ActionForm>
            </Card>
          )}
          {paid && a.renews && !a.nextPlan && (
            <Card>
              <CardHeader title={t("platform.currentTerms")} description={t("platform.currentTermsHint")} />
              <div className="p-4 sm:p-5">
                <ActionButton action={renewOnCurrentTermsAction} hidden={{ id }} confirm={t("platform.currentTermsConfirm")}>
                  {t("platform.currentTermsButton")}
                </ActionButton>
              </div>
            </Card>
          )}
        </div>

        <Card>
          <CardHeader title={t("subscription.history")} />
          {a.events.length === 0 ? <p className="p-4 text-sm text-ink-muted sm:p-5">{t("platform.noHistory")}</p> : <EventList events={a.events} locale={locale} t={t} timeZone="UTC" />}
        </Card>
      </div>
    </>
  );
}
