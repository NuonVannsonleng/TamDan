// Record a payment: find a learner (billing details only), choose a currency, then the payment form.
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Search, UserSearch } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass, cx } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { PAYMENT_METHODS, REFERENCE_REQUIRED, findBillingStudents, invoiceLearner, openInvoices } from "@/server/services/payments";
import { intlLocale } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { Denied, FilterField, Money, firstParam, fmtDate } from "../ui";
import { PaymentForm } from "./client";

export async function generateMetadata() {
  return { title: (await getT())("payments.new.title") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function NewPaymentPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  if (!moduleEnabled(ctx, "fees") || !can(ctx, "finance.view") || !can(ctx, "payments.record"))
    return <Denied title={t("payments.new.title")} moduleOn={moduleEnabled(ctx, "fees")} t={t} />;

  const here = `/w/${slug}/finance/payments/new`;
  const back = { href: `/w/${slug}/finance/payments`, label: t("payments.list.title") };
  const invoiceId = firstParam(sp.invoice);
  let personId = firstParam(sp.student);

  let open: Awaited<ReturnType<typeof openInvoices>> | null = null;
  try {
    if (!personId && invoiceId) personId = await invoiceLearner(ctx, invoiceId);
    if (personId) open = await openInvoices(ctx, personId);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }

  if (!open) {
    const q = firstParam(sp.q).trim();
    const found = q ? await findBillingStudents(ctx, q) : [];
    return (
      <>
        <PageHeader title={t("payments.new.title")} description={t("payments.new.findIntro")} back={back} />
        <Card className="mb-5">
          <form method="get" className="flex flex-wrap items-end gap-3 p-4 sm:p-5">
            <div className="min-w-0 flex-1 basis-60">
              <FilterField id="find" label={t("payments.new.find")} hint={t("payments.new.findHint")}>
                <input id="find" name="q" type="search" minLength={2} maxLength={100} required defaultValue={q} aria-describedby="find-hint" className={inputClass} />
              </FilterField>
            </div>
            <button type="submit" className={buttonClass("primary")}>
              <Search aria-hidden className="h-4 w-4" />
              {t("common.search")}
            </button>
          </form>
        </Card>
        {q && (
          <Card>
            {found.length === 0 ? (
              <EmptyState icon={UserSearch} title={t("payments.new.notFound")} body={t("payments.new.notFoundBody")} />
            ) : (
              <>
                <CardHeader title={t("payments.new.results")} description={found.length === 20 ? t("payments.new.first20") : undefined} />
                <ul className="divide-y divide-line">
                  {found.map((s) => (
                    <li key={s.person_id}>
                      <Link href={`${here}?student=${s.person_id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2 sm:px-5">
                        <span className="block break-words font-medium text-brand-800">
                          {s.display_name}
                          {s.local_name && s.local_name !== s.display_name && <span className="font-normal text-ink"> · {s.local_name}</span>}
                        </span>
                        <span className="block text-sm text-ink-muted">
                          {s.student_number} · {s.campus_name}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        )}
      </>
    );
  }

  const { student, currencies } = open;
  const wanted = currencies.find((c) => c.invoices.some((i) => i.id === invoiceId)) ?? currencies.find((c) => c.currency === firstParam(sp.currency)) ?? (currencies.length === 1 ? currencies[0] : null);
  const first = wanted?.invoices.find((i) => i.id === invoiceId) ?? null;

  return (
    <>
      <PageHeader title={t("payments.new.title")} description={t("payments.new.recordsOnly")} back={back} />
      <Card className="mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold">{student.display_name}</h2>
            <p className="text-sm text-ink-muted">
              {[student.local_name !== student.display_name ? student.local_name : null, student.student_number, student.campus_name].filter(Boolean).join(" · ")}
            </p>
          </div>
          <LinkButton href={here} variant="secondary">
            {t("payments.new.otherLearner")}
          </LinkButton>
        </div>
      </Card>

      {invoiceId && !first && (
        <Alert tone="info" className="mb-5">
          {t("payments.new.invoiceNotOpen")}
        </Alert>
      )}

      {currencies.length === 0 ? (
        <Card>
          <EmptyState icon={CheckCircle2} title={t("payments.new.nothingOwed")} body={t("payments.new.nothingOwedBody")} />
        </Card>
      ) : (
        <>
          {currencies.length > 1 && (
            <Card className="mb-5">
              <CardHeader title={t("payments.new.currency")} description={t("payments.new.currencyHint")} />
              <ul className="flex flex-wrap gap-2 p-4 sm:p-5">
                {currencies.map((c) => (
                  <li key={c.currency}>
                    <Link
                      href={`${here}?student=${student.person_id}&currency=${c.currency}`}
                      aria-current={c.currency === wanted?.currency ? "true" : undefined}
                      className={cx(
                        "inline-flex min-h-11 flex-wrap items-center gap-x-2 rounded-lg border px-4 py-2 text-sm font-medium",
                        c.currency === wanted?.currency ? "border-brand-700 bg-brand-50 text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
                      )}
                    >
                      {t("payments.new.owes", { amount: formatMoney(c.balanceMinor, c.currency) })}
                      {c.overdueMinor > 0 && (
                        <span className="text-warn">
                          {t("payments.field.overdue")} <Money minor={c.overdueMinor} currency={c.currency} />
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {wanted && (
            <PaymentForm
              key={`${student.person_id}-${wanted.currency}`}
              slug={slug}
              personId={student.person_id}
              currency={wanted.currency}
              today={ctx.today}
              firstInvoiceId={first?.id ?? null}
              invoices={wanted.invoices.map((i) => ({
                id: i.id,
                number: i.number,
                description: i.description,
                balanceMinor: i.balance_minor,
                overdueMinor: i.overdue_minor,
                nextDue: i.next_due ? fmtDate(i.next_due, locale) : null,
              }))}
              methods={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`payments.method.${m}`), needsReference: REFERENCE_REQUIRED.includes(m) }))}
            />
          )}
        </>
      )}
    </>
  );
}
