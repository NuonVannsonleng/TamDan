import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InvoiceDocument } from "@/components/subscription";
import { getCurrentUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { operatorInvoice } from "@/server/services/platform-billing";
import { intlLocale } from "@/lib/i18n";
import { minorToDecimal } from "@/lib/money";
import { PrintButton } from "@/app/w/[slug]/reports/print-button";
import { CreditForm, PaymentForm, ReverseForm, VoidForm } from "./forms";

export default async function OperatorInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const t = await getT();
  const lang = await getLocale();
  let d: Awaited<ReturnType<typeof operatorInvoice>>;
  try {
    d = await operatorInvoice(user, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const v = d.invoice;
  const left = minorToDecimal(v.amount_minor - v.settled_minor, v.currency);
  return (
    <div className="mx-auto max-w-3xl">
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href={`/platform/institutions/${v.institution_id}`} className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {v.billed_to}
        </Link>
        <PrintButton />
      </div>
      <InvoiceDocument
        invoice={v}
        entries={d.entries}
        today={d.today}
        lang={lang}
        locale={intlLocale(lang)}
        t={t}
        entryAction={(e) => (e.kind !== "reversal" && !e.reversed && v.status !== "void" ? <ReverseForm entryId={e.id} settled={v.status === "paid"} /> : null)}
      />
      {v.status === "open" && (
        // A new key after every recorded entry, so the next payment isn't taken for a repeat.
        <div className="no-print mt-5 space-y-5" key={v.settled_minor}>
          <PaymentForm invoiceId={v.id} currency={v.currency} left={left} today={d.today} requestKey={randomUUID()} />
          <CreditForm invoiceId={v.id} currency={v.currency} requestKey={randomUUID()} />
          {v.settled_minor === 0 && <VoidForm invoiceId={v.id} renewal={v.purpose === "renewal"} />}
        </div>
      )}
    </div>
  );
}
