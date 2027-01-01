// Choose what to pay: one invoice, and how much of it.
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { CheckCircle2, ChevronRight, FileText } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { feeLearners } from "@/server/services/payments";
import { payable } from "@/server/services/online-payments";
import { intlLocale } from "@/lib/i18n";
import { formatMoney, minorToDecimal } from "@/lib/money";
import { Denied, firstParam, fmtDate } from "../../finance/payments/ui";
import { PaySteps } from "./steps";
import { AmountForm } from "./amount-form";

export async function generateMetadata() {
  return { title: (await getT())("khqr.pay.title") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function PayPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "fees")) return <Denied title={t("khqr.pay.title")} moduleOn={false} t={t} />;
  const learners = await feeLearners(ctx);
  const learner = learners.find((l) => l.person_id === firstParam(sp.learner)) ?? learners[0];
  const back = { href: `/w/${slug}/fees${learner ? `?learner=${learner.person_id}` : ""}`, label: t("nav.myFees") };
  const { mode, invoices, max } = learner ? await payable(ctx, learner.person_id) : { mode: "off" as const, invoices: [], max: undefined };
  if (!learner || mode === "off")
    return (
      <>
        <PageHeader back={back} title={t("khqr.pay.title")} />
        <Alert tone="info">{t("khqr.pay.off")}</Alert>
      </>
    );
  const chosen = invoices.find((i) => i.id === firstParam(sp.invoice)) ?? (invoices.length === 1 ? invoices[0] : null);
  const locale = intlLocale(await getLocale());
  const limit = chosen ? max?.[chosen.currency] : undefined;
  const fits = (minor: number) => limit === undefined || minor <= limit;
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader back={back} title={t("khqr.pay.title")} description={`${learner.display_name}, ${learner.student_number}`} />
      {mode === "test" && (
        <Alert tone="warning" className="mb-4">
          {t("khqr.testMode")}
        </Alert>
      )}
      {invoices.length > 0 && <PaySteps at={1} t={t} />}
      {!invoices.length ? (
        <Card>
          <EmptyState icon={CheckCircle2} title={t("portal.nothingOwed")} actions={<LinkButton href={back.href}>{t("portal.feesAll")}</LinkButton>} />
        </Card>
      ) : !chosen ? (
        <Card>
          <CardHeader title={t("khqr.pay.which")} />
          <ul className="divide-y divide-line">
            {invoices.map((i) => (
              <li key={i.id}>
                <Link href={`/w/${slug}/fees/pay?learner=${learner.person_id}&invoice=${i.id}`} className="group flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-surface-2 sm:px-5">
                  <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-800">
                    <FileText className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium">{i.description}</span>
                    <span className="block text-sm text-ink-muted">
                      {i.number}
                      {i.due_on && `, ${t("khqr.pay.dueOn", { date: fmtDate(i.due_on, locale) })}`}
                    </span>
                  </span>
                  <strong className="shrink-0 tabular-nums">{formatMoney(i.balance_minor, i.currency)}</strong>
                  <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Card>
          <CardHeader title={chosen.description} description={chosen.number} />
          {limit !== undefined && (
            <Alert tone="info" className="mx-4 mt-4 sm:mx-5">
              {t("khqr.pay.limit", { amount: formatMoney(limit, chosen.currency) })}
            </Alert>
          )}
          <AmountForm
            slug={slug}
            personId={learner.person_id}
            requestKey={randomUUID()}
            invoice={{
              id: chosen.id,
              currency: chosen.currency,
              full: !fits(chosen.balance_minor) ? null : { value: minorToDecimal(chosen.balance_minor, chosen.currency), label: formatMoney(chosen.balance_minor, chosen.currency) },
              due: chosen.due_minor === null || !fits(chosen.due_minor) ? null : { value: minorToDecimal(chosen.due_minor, chosen.currency), label: formatMoney(chosen.due_minor, chosen.currency), on: fmtDate(chosen.due_on!, locale) },
            }}
          />
        </Card>
      )}
    </div>
  );
}
