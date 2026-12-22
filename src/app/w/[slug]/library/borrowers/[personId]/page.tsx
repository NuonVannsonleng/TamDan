import { notFound } from "next/navigation";
import { BookOpen } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getBorrower, isBorrower } from "@/server/services/library";
import { fmtDate } from "../../../attendance/format";
import { LoanButtons } from "../../loan-buttons";
import { DueBadge, ItemLine, LibraryNotice, LibraryTabs, LoanHistory } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("library.borrower.title") };
}

/** One borrower's loans, for library staff. Also works for someone who left with a book. */
export default async function BorrowerPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) notFound();
  const v = await getBorrower(ctx, personId).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const p = v.person;
  return (
    <>
      <PageHeader
        title={p.display_name}
        description={[p.local_name !== p.display_name && p.local_name, p.number, p.detail].filter(Boolean).join(" · ")}
        back={{ href: `/w/${slug}/library/loans?state=open`, label: t("library.loans.title") }}
        actions={!p.left && <LinkButton href={`/w/${slug}/library?person=${p.person_id}`}>{t("library.borrower.lend")}</LinkButton>}
      />
      <LibraryTabs slug={slug} mine={isBorrower(ctx)} t={t} />
      <div className="space-y-5">
        {p.left && <Alert tone="warning">{t("library.loans.left")}</Alert>}
        <Card>
          <CardHeader
            title={t("library.borrower.open")}
            description={v.openTotal > v.open.length ? t("library.borrower.elsewhere", { n: v.openTotal - v.open.length }) : undefined}
            actions={<Badge tone={v.openTotal >= v.limit ? "warn" : "neutral"}>{t("library.desk.ofLimit", { n: v.openTotal, limit: v.limit })}</Badge>}
          />
          {v.open.length === 0 ? (
            <EmptyState icon={BookOpen} title={t("library.desk.noLoans")} />
          ) : (
            <ul className="divide-y divide-line">
              {v.open.map((l) => (
                <li key={l.id} className="space-y-2 px-4 py-3 sm:px-5">
                  <ItemLine title={l.title} author={l.author} facts={[l.code, l.campus_name, t("library.loan.since", { date: fmtDate(locale, l.loaned_on) }), t("library.loan.renewals", { n: l.renewals })]} />
                  <DueBadge dueOn={l.due_on} daysLate={l.days_late} locale={locale} t={t} />
                  <LoanButtons slug={slug} loan={l} staff />
                </li>
              ))}
            </ul>
          )}
        </Card>
        {v.ready.length > 0 && (
          <Card>
            <CardHeader title={t("library.hold.ready")} />
            <ul className="divide-y divide-line">
              {v.ready.map((h) => (
                <li key={h.id} className="px-4 py-3 sm:px-5">
                  <ItemLine title={h.title} facts={[h.code, t("library.hold.until", { date: fmtDate(locale, h.ready_until) })]} />
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card>
          <CardHeader title={t("library.history.title")} />
          <LoanHistory loans={v.history} locale={locale} t={t} />
        </Card>
      </div>
    </>
  );
}
