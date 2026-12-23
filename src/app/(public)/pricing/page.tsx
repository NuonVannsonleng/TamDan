import Link from "next/link";
import { PublicShell } from "@/components/brand";
import { Card, cx, LinkButton } from "@/components/ui";
import { PlanLimits, PlanPrice, rowName } from "@/components/subscription";
import { getLocale, getT } from "@/server/i18n";
import { offeredPlans, publicTerms } from "@/server/services/subscriptions";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: (await getT())("subscription.pricing.title") };
}

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ interval?: string }> }) {
  const interval = (await searchParams).interval === "year" ? "year" : "month";
  const t = await getT();
  const lang = await getLocale();
  const [plans, terms] = await Promise.all([offeredPlans(), publicTerms()]);
  return (
    <PublicShell wide>
      <h1 className="text-2xl font-semibold tracking-tight text-navy-900 sm:text-3xl">{t("subscription.pricing.title")}</h1>
      <p className="mt-2 max-w-2xl text-ink-muted">{t("subscription.pricing.body", { days: terms.trialDays, grace: terms.graceDays })}</p>
      <nav aria-label={t("subscription.billedEvery")} className="mt-6 inline-flex rounded-lg border border-line bg-white p-1 text-sm">
        {(["month", "year"] as const).map((i) => (
          <Link
            key={i}
            href={`/pricing?interval=${i}`}
            aria-current={i === interval ? "true" : undefined}
            className={cx("inline-flex min-h-10 items-center rounded-md px-3", i === interval && "bg-brand-700 font-medium text-white")}
          >
            {t(`subscription.interval.${i}`)}
          </Link>
        ))}
      </nav>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => (
          <Card key={p.id} className="p-5">
            <h2 className="font-semibold">{rowName(p, lang)}</h2>
            <PlanPrice plan={p} interval={interval} t={t} />
            <div className="mt-4">
              <PlanLimits plan={p} t={t} />
            </div>
          </Card>
        ))}
      </div>
      <p className="mt-6 max-w-2xl text-sm text-ink-muted">{t("subscription.pricing.payment")}</p>
      <LinkButton href="/create" className="mt-4">
        {t("subscription.pricing.start")}
      </LinkButton>
    </PublicShell>
  );
}
