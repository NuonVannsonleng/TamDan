import Link from "next/link";
import { notFound } from "next/navigation";
import { InvoiceDocument } from "@/components/subscription";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { subscriptionInvoice } from "@/server/services/subscriptions";
import { intlLocale } from "@/lib/i18n";
import { PrintButton } from "../../../reports/print-button";
import { withdrawInvoiceAction } from "../../actions";

export async function generateMetadata() {
  return { title: (await getT())("subscription.invoice.title") };
}

export default async function SubscriptionInvoicePage({ params }: { params: Promise<{ slug: string; invoiceId: string }> }) {
  const { slug, invoiceId } = await params;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "subscription.manage")) notFound();
  const t = await getT();
  const lang = await getLocale();
  let d: Awaited<ReturnType<typeof subscriptionInvoice>>;
  try {
    d = await subscriptionInvoice(ctx, invoiceId);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const { invoice } = d;
  return (
    <div className="mx-auto max-w-3xl">
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href={`/w/${slug}/subscription`} className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {t("nav.subscription")}
        </Link>
        <PrintButton />
      </div>
      <InvoiceDocument invoice={invoice} entries={d.entries} today={ctx.plan.today} lang={lang} locale={intlLocale(lang)} t={t} />
      {invoice.status === "open" && (
        <div className="no-print mt-4 space-y-3 text-sm text-ink-muted">
          <p>{t("subscription.invoice.confirmNote")}</p>
          {invoice.purpose !== "renewal" && invoice.settled_minor === 0 && (
            <ActionButton action={withdrawInvoiceAction} hidden={{ slug, id: invoice.id }} variant="ghost" confirm={t("subscription.invoice.withdrawConfirm")}>
              {t("subscription.invoice.withdraw")}
            </ActionButton>
          )}
        </div>
      )}
    </div>
  );
}
