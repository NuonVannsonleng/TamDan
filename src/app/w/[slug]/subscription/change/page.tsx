// Shows exactly what a plan change means before anything happens.
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { Alert, Card, CardHeader, LinkButton, PageHeader } from "@/components/ui";
import { fmtDay, PlanLimits, rowName } from "@/components/subscription";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { previewPlanChange, publicTerms, type PlanChange } from "@/server/services/subscriptions";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { SettingsNoAccess } from "../../settings/no-access";
import { ConfirmChange } from "./confirm";

export async function generateMetadata() {
  return { title: (await getT())("subscription.change.title") };
}

export default async function ChangePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ plan?: string; interval?: string }> }) {
  const { slug } = await params;
  const q = await searchParams;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "subscription.manage")) return <SettingsNoAccess titleKey="nav.subscription" />;
  const t = await getT();
  const lang = await getLocale();
  let c: PlanChange;
  try {
    c = await previewPlanChange(ctx, { planId: q.plan, interval: q.interval });
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const { graceDays } = await publicTerms();
  const base = `/w/${slug}/subscription`;
  const name = rowName(c.plan, lang);
  const amount = formatMoney(c.amountMinor, c.currency);
  const per = t(`subscription.per.${c.interval}`);
  const date = fmtDay(c.startsOn, intlLocale(lang));
  const later = c.startsOn > ctx.plan.today;

  const facts: string[] = [];
  if (c.kind === "invoice") {
    facts.push(t("subscription.change.invoice", { amount, per }));
    facts.push(t(later ? "subscription.change.afterTrial" : "subscription.change.whenPaid", { date }));
    facts.push(t("subscription.change.grace", { days: graceDays }));
  } else if (c.kind === "upgrade") {
    facts.push(t("subscription.change.upgrade", { amount, days: c.proration!.days, of: c.proration!.of }));
    facts.push(t("subscription.change.whenPaid"));
    facts.push(t("subscription.change.renewalPrice", { amount: formatMoney(c.interval === "month" ? c.plan.price_month_minor : c.plan.price_year_minor, c.currency), per }));
  } else if (c.kind === "at_renewal") {
    facts.push(t("subscription.change.atRenewal", { date }));
    facts.push(c.amountMinor ? t("subscription.change.renewalInvoice", { amount }) : t("subscription.change.noCharge"));
  } else if (c.kind === "free") {
    facts.push(t(later ? "subscription.change.freeLater" : "subscription.change.freeNow", { date }));
    facts.push(t("subscription.change.noCharge"));
  } else if (c.kind === "keep") facts.push(t("subscription.change.keep", { plan: name }));
  if (c.replacesInvoice) facts.push(t("subscription.change.replaces", { number: c.replacesInvoice }));
  if (c.kind !== "keep" && (c.plan.student_limit !== null || c.plan.campus_limit !== null)) facts.push(t("subscription.change.limits"));

  const students = c.blocked === "students";
  return (
    <>
      <PageHeader back={{ href: base, label: t("nav.subscription") }} title={t("subscription.change.heading", { plan: name, interval: t(`subscription.interval.${c.interval}`) })} />
      <div className="max-w-2xl space-y-5">
        {c.kind === "current" ? (
          <Alert tone="info">{t("subscription.change.current")}</Alert>
        ) : c.blocked ? (
          <Alert tone="error" title={t("subscription.change.tooSmall")}>
            {t(students ? "subscription.change.blockedStudents" : "subscription.change.blockedCampuses", {
              used: students ? c.usage.students : c.usage.campuses,
              limit: students ? c.plan.student_limit : c.plan.campus_limit,
            })}
          </Alert>
        ) : (
          <>
            <Card>
              <CardHeader title={t("subscription.change.whatHappens")} />
              <ul className="list-disc space-y-2 py-4 pl-9 pr-4 text-sm">
                {facts.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title={t("subscription.change.included")} />
              <div className="p-4 sm:p-5">
                <PlanLimits plan={c.plan} t={t} />
              </div>
            </Card>
            {c.viewOnly.length > 0 && (
              <Alert tone="warning" title={t("subscription.change.viewOnly")}>
                <p>{t("subscription.change.viewOnlyBody")}</p>
                <ul className="mt-1 list-disc pl-5">
                  {c.viewOnly.map((m) => (
                    <li key={m}>{t(`module.${m}`)}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <ConfirmChange slug={slug} base={base} planId={c.plan.id} interval={c.interval} requestKey={randomUUID()} expected={{ kind: c.kind, amountMinor: c.amountMinor, startsOn: c.startsOn }} />
          </>
        )}
        {(c.kind === "current" || c.blocked) && (
          <LinkButton href={base} variant="secondary">
            {t("common.back")}
          </LinkButton>
        )}
      </div>
    </>
  );
}
