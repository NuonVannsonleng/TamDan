// New invoice for one learner: find the learner, enter charges, check the preview, issue.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Search } from "lucide-react";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { searchLearners, singleInvoiceForm } from "@/server/services/fees";
import { formatMoney, formatPercentBp } from "@/lib/money";
import { Denied, LearnerLine, firstParam } from "../ui";
import { InvoiceForm } from "./invoice-form";

export async function generateMetadata() {
  return { title: (await getT())("fees.single.title") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function NewInvoicePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}/finance`;
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "fees.manage")) return <Denied title={t("fees.single.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;
  const personId = firstParam(sp.student);

  if (!personId) {
    const q = firstParam(sp.q).slice(0, 100);
    const rows = await searchLearners(ctx, q);
    return (
      <>
        <PageHeader title={t("fees.single.title")} description={t("fees.single.chooseLearner")} back={{ href: `${base}/invoices`, label: t("fees.invoices.title") }} />
        <Card>
          <form method="get" role="search" className="flex flex-wrap items-end gap-2 border-b border-line p-4 sm:px-5">
            <div className="min-w-0 flex-1 basis-56">
              <label htmlFor="learner-q" className="mb-1 block text-sm font-medium text-ink">
                {t("fees.searchLearner")}
              </label>
              <input id="learner-q" name="q" type="search" defaultValue={q} maxLength={100} required className={inputClass} />
            </div>
            <button type="submit" className={buttonClass()}>
              {t("common.search")}
            </button>
          </form>
          {q === "" ? (
            <EmptyState icon={Search} title={t("fees.searchFirst")} />
          ) : rows.length === 0 ? (
            <EmptyState icon={Search} title={t("fees.noLearnerFound")} body={t("fees.noLearnerFoundBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((s) => (
                <li key={s.person_id}>
                  <Link href={`${base}/invoices/new?student=${s.person_id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2 sm:px-5">
                    <LearnerLine student={s} extra={s.status === "active" ? undefined : t(`fees.studentStatus.${s.status}`)} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </>
    );
  }

  let data: Awaited<ReturnType<typeof singleInvoiceForm>>;
  try {
    data = await singleInvoiceForm(ctx, personId);
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const { student, awards } = data;
  return (
    <>
      <PageHeader
        title={t("fees.single.title")}
        description={`${student.display_name} · ${student.student_number} · ${student.campus_name} · ${t(`fees.studentStatus.${student.status}`)}`}
        back={{ href: `${base}/students/${student.person_id}`, label: t("fees.account.title") }}
      />
      <InvoiceForm
        slug={slug}
        personId={student.person_id}
        currency={ctx.institution.currency}
        today={ctx.today}
        awards={awards.map((a) => ({ id: a.awardId, label: `${a.name} (${a.kind === "percent" ? formatPercentBp(a.percentBp ?? 0) : formatMoney(a.amountMinor ?? 0, a.currency ?? ctx.institution.currency)})` }))}
      />
    </>
  );
}
