import Link from "next/link";
import { FileText } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Alert, Card, EmptyState, LinkButton } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getLocale, getT } from "@/server/i18n";
import { requireUser } from "@/server/auth/session";
import { listMyApplications, WITHDRAWABLE, DECIDED_STATUSES } from "@/server/services/admissions";
import { intlLocale } from "@/lib/i18n";
import { ApplicationStatusBadge, fmtDate, fmtDateTime } from "@/app/w/[slug]/admissions/ui";
import { withdrawApplicationAction } from "../apply/actions";

export const metadata = { title: "My applications" };

/** The signed-in account's own applications, across institutions. Nobody else's are reachable. */
export default async function MyApplicationsPage({ searchParams }: { searchParams: Promise<{ submitted?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("/applications");
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const apps = await listMyApplications(user);
  return (
    <PublicShell wide>
      <div className="mx-auto max-w-2xl">
        <Link href="/home" className="mb-1 inline-block text-sm text-brand-700 hover:underline">
          ← {t("admissions.mine.home")}
        </Link>
        <h1 className="mb-2 text-2xl font-semibold text-navy-900">{t("admissions.mine.title")}</h1>
        <p className="mb-6 text-ink-muted">{t("admissions.mine.intro")}</p>
        {sp.submitted && (
          <Alert tone="success" className="mb-4">
            {t("admissions.mine.submitted")}
          </Alert>
        )}
        {apps.length === 0 ? (
          <Card>
            <EmptyState icon={FileText} title={t("admissions.mine.empty")} body={t("admissions.mine.emptyBody")} />
          </Card>
        ) : (
          <ul className="space-y-4">
            {apps.map((a) => {
              const tz = a.timezone;
              const decided = DECIDED_STATUSES.includes(a.status);
              return (
                <li key={a.id}>
                  <Card className="space-y-3 p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm text-ink-muted">{a.institution_name}</p>
                        <h2 className="break-words text-lg font-semibold text-ink">{a.cycle_name}</h2>
                        <p className="text-sm text-ink-muted">{[a.program_name, a.campus_name].filter(Boolean).join(" · ")}</p>
                      </div>
                      <ApplicationStatusBadge status={a.status} t={t} />
                    </div>
                    <p className="text-sm text-ink">
                      {t("admissions.mine.applicant", { name: `${a.given_name} ${a.family_name}`.trim() || "—" })}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {a.submitted_at
                        ? t("admissions.mine.submittedOn", { date: fmtDateTime(a.submitted_at, locale, tz) })
                        : t("admissions.mine.draftUntil", { date: fmtDate(a.closes_on, locale) })}
                    </p>
                    <p className="text-sm text-ink-muted">{t(`admissions.mine.next.${a.status}`)}</p>
                    {decided && a.decision_note && (
                      <div className="rounded-lg border border-line bg-surface p-3">
                        <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{t("admissions.mine.message")}</p>
                        <p className="mt-0.5 whitespace-pre-line break-words text-sm text-ink">{a.decision_note}</p>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {a.status === "draft" && a.cycle_open && (
                        <LinkButton href={`/apply/${a.institution_slug}/${a.cycle_id}`} size="sm">
                          {t("admissions.mine.continue")}
                        </LinkButton>
                      )}
                      {WITHDRAWABLE.includes(a.status) && (
                        <ActionButton action={withdrawApplicationAction} hidden={{ applicationId: a.id, version: String(a.version) }} confirm={t("admissions.mine.withdrawConfirm")} variant="secondary">
                          {t("admissions.mine.withdraw")}
                        </ActionButton>
                      )}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </PublicShell>
  );
}
