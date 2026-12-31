import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { PublicShell } from "@/components/brand";
import { Alert } from "@/components/ui";
import { intlLocale } from "@/lib/i18n";
import { requireUser } from "@/server/auth/session";
import { getLocale, getT } from "@/server/i18n";
import { twoStepClosed, twoStepState } from "@/server/services/two-step";
import { ManageTwoStep, SetUpTwoStep } from "./client";

export const metadata = { title: "Two-step sign-in" };

export default async function TwoStep({ searchParams }: { searchParams: Promise<{ why?: string; next?: string }> }) {
  const user = await requireUser("/account/two-step");
  const sp = await searchParams;
  const next = sp.next?.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/account";
  const t = await getT();
  const state = await twoStepState(user.id);
  const closed = twoStepClosed();
  return (
    <PublicShell wide>
      <div className="mx-auto max-w-xl space-y-4">
        <Link href="/account" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-brand-700 hover:underline">
          <ArrowLeft aria-hidden className="h-4 w-4" />
          {t("auth.account")}
        </Link>
        <div>
          <h1 className="text-2xl font-semibold text-heading">{t("twoStep.title")}</h1>
          <p className="mt-1 text-ink-muted">
            {state ? t("twoStep.since", { date: new Intl.DateTimeFormat(intlLocale(await getLocale()), { dateStyle: "long", timeZone: "Asia/Phnom_Penh" }).format(new Date(state.since)) }) : t("twoStep.intro")}
          </p>
        </div>
        {!state && (sp.why === "school" || sp.why === "platform") && <Alert tone="info">{t(`twoStep.why.${sp.why}`)}</Alert>}
        {state ? <ManageTwoStep codesLeft={state.codesLeft} /> : closed ? <Alert tone="warning">{t(`twoStep.error.${closed}`)}</Alert> : <SetUpTwoStep next={next} />}
      </div>
    </PublicShell>
  );
}
