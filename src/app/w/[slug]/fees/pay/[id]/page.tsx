// The code to scan. The page asks the server every few seconds; the server asks the bank.
import { notFound } from "next/navigation";
import { CheckCircle2, Clock3, Hourglass } from "lucide-react";
import { Alert, Card, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getOnlinePayment, type OnlinePaymentView } from "@/server/services/online-payments";
import { formatMoney } from "@/lib/money";
import { qrPath } from "@/lib/qr";
import { PaidMark, PaySteps } from "../steps";
import { CodeCard, Watch } from "./code";

export async function generateMetadata() {
  return { title: (await getT())("khqr.pay.title") };
}

export default async function CodePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "fees")) notFound();
  const t = await getT();
  let p: OnlinePaymentView;
  try {
    p = await getOnlinePayment(ctx, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const base = `/w/${slug}`;
  const amount = formatMoney(p.amount_minor, p.currency);
  const again = `${base}/fees/pay?learner=${p.person_id}`;
  const state =
    p.state === "paid" ? { Icon: CheckCircle2, tone: "bg-ok-solid", title: t("khqr.done.title", { amount }), body: t("khqr.done.body", { number: p.invoice_number }) }
    : p.state === "review" || p.state === "resolved" ? { Icon: Hourglass, tone: "bg-warn-solid", title: t("khqr.review.title", { amount }), body: t("khqr.review.body") }
    : p.state === "late" || p.state === "expired" ? { Icon: Clock3, tone: "bg-navy-700", title: t("khqr.late.title"), body: t(p.state === "late" ? "khqr.late.body" : "khqr.expired.body") }
    : null;
  return (
    <div className="mx-auto max-w-md">
      <PageHeader back={{ href: `${base}/fees?learner=${p.person_id}`, label: t("nav.myFees") }} title={t("khqr.pay.title")} />
      {p.test && (
        <Alert tone="warning" className="mb-4">
          {t("khqr.testMode")}
        </Alert>
      )}
      {(p.state === "waiting" || p.state === "paid") && <PaySteps at={p.state === "paid" ? 3 : 2} t={t} />}
      {(p.state === "waiting" || p.state === "late") && <Watch slug={slug} id={p.id} until={new Date(p.expires_at).getTime()} state={p.state} />}
      {p.state === "waiting" && p.qr ? (
        <CodeCard slug={slug} id={p.id} test={p.test} qr={qrPath(p.qr)} receiver={p.receiver} amount={amount} invoice={p.invoice_number} until={new Date(p.expires_at).getTime()} />
      ) : (
        state && (
          <Card className="p-6 text-center" role="status">
            {p.state === "paid" ? (
              <PaidMark />
            ) : (
            <span className={`mx-auto flex h-16 w-16 animate-pop items-center justify-center rounded-full text-white ${state.tone}`}>
              <state.Icon aria-hidden className="h-9 w-9" />
            </span>
            )}
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-heading">{state.title}</h2>
            <p className="mt-1 text-ink-muted">{state.body}</p>
            <div className="mt-5 flex flex-col gap-2">
              {p.payment_id && <LinkButton href={`${base}/finance/receipts/${p.payment_id}`}>{t("khqr.done.receipt")}</LinkButton>}
              {(p.state === "late" || p.state === "expired") && <LinkButton href={again}>{t("khqr.late.again")}</LinkButton>}
              <LinkButton href={`${base}/fees?learner=${p.person_id}`} variant="secondary">
                {t("portal.feesAll")}
              </LinkButton>
            </div>
          </Card>
        )
      )}
    </div>
  );
}
