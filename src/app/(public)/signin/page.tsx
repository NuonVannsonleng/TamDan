import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert, LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";
import { invitedEmailFor } from "../invite-email";
import { getCurrentUser } from "@/server/auth/session";
import { AuthScene } from "../auth-scene";
import { SceneLine } from "../scene-line";
import { SignInForm } from "../forms";
import { demoPeople, isDemoSite } from "@/server/demo-site";

export const metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  if (await getCurrentUser()) redirect(sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/home");
  return (
    <AuthScene
      intro={<SceneLine title={t("welcome.title")} body={t("welcome.body")} />}
      note={t(isDemoSite() ? "demoSite.note" : "auth.simulated")}
      card={
        <>
          <h1 className="mb-4 text-xl font-semibold tracking-tight text-heading">{t("auth.signinTitle")}</h1>
          {sp.reset && (
            <Alert tone="success" className="mb-4">
              {t("auth.resetDone")}
            </Alert>
          )}
          <SignInForm next={sp.next} email={await invitedEmailFor(sp.next)} people={await demoPeople()} />
          <p className="mt-2 text-center">
            <Link href="/forgot" className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
              {t("auth.forgot")}
            </Link>
          </p>
          {!isDemoSite() && (
            <div className="border-t border-line pt-5">
              <LinkButton href={`/signup${sp.next ? `?next=${encodeURIComponent(sp.next)}` : ""}`} variant="accent" size="lg" className="w-full">
                {t("welcome.newAccount")}
              </LinkButton>
            </div>
          )}
        </>
      }
    />
  );
}
