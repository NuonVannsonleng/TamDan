import Link from "next/link";
import { getT } from "@/server/i18n";
import { publicTerms } from "@/server/services/subscriptions";
import { invitedEmailFor } from "../invite-email";
import { AuthScene } from "../auth-scene";
import { SceneLine } from "../scene-line";
import { SignUpForm } from "../forms";
import { Alert } from "@/components/ui";
import { isDemoSite } from "@/server/demo-site";

export const metadata = { title: "Create account" };

export default async function SignUp({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const invited = sp.next?.startsWith("/invite/");
  const { trialDays } = await publicTerms();
  return (
    <AuthScene
      intro={
        <SceneLine title={t(invited ? "welcome.signupInvited" : "welcome.start.title")} body={invited ? t("welcome.signupInvitedBody") : t("welcome.start.body", { days: trialDays })}>
          {!invited && (
            <ol className="mt-8 space-y-4">
              {[1, 2, 3].map((n) => (
                <li key={n} className="flex items-baseline gap-4">
                  <span aria-hidden className="w-6 shrink-0 text-2xl font-semibold tabular-nums text-brand-400">
                    {n}
                  </span>
                  <span className="text-lg">{t(`welcome.start.step${n}`)}</span>
                </li>
              ))}
            </ol>
          )}
        </SceneLine>
      }
      note={t(isDemoSite() ? "demoSite.note" : "auth.simulated")}
      card={
        <>
          <h1 className="mb-4 text-xl font-semibold tracking-tight text-heading">{t("auth.signupTitle")}</h1>
          {isDemoSite() ? (
            <Alert tone="info" title={t("demoSite.closed")}>
              {t("demoSite.closedBody")}
            </Alert>
          ) : (
            <SignUpForm next={sp.next} email={await invitedEmailFor(sp.next)} />
          )}
          <p className="mt-3 text-center text-sm">
            <Link href="/privacy" className="inline-flex min-h-11 items-center text-brand-700 hover:underline">
              {t("privacy.legal.read")}
            </Link>
          </p>
          <p className="mt-4 border-t border-line pt-3 text-center text-sm">
            {t("auth.haveAccount")}{" "}
            <Link href={`/signin${sp.next ? `?next=${encodeURIComponent(sp.next)}` : ""}`} className="inline-flex min-h-11 items-center font-medium text-brand-700 hover:underline">
              {t("auth.signin")}
            </Link>
          </p>
        </>
      }
    />
  );
}
