import Link from "next/link";
import { redirect } from "next/navigation";
import { PublicShell } from "@/components/brand";
import { Alert, Card } from "@/components/ui";
import { getT } from "@/server/i18n";
import { invitedEmailFor } from "../invite-email";
import { getCurrentUser } from "@/server/auth/session";
import { SignInForm } from "../forms";

export const metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  if (await getCurrentUser()) redirect(sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/home");
  return (
    <PublicShell>
      <h1 className="mb-6 text-2xl font-semibold text-navy-900">{t("auth.signinTitle")}</h1>
      {sp.reset && <Alert tone="success" className="mb-4">{t("auth.resetDone")}</Alert>}
      <Card className="p-5">
        <SignInForm next={sp.next} email={await invitedEmailFor(sp.next)} />
        <div className="mt-4 flex flex-wrap justify-between gap-2 text-sm">
          <Link href="/forgot" className="text-teal-700 underline">
            {t("auth.forgot")}
          </Link>
          <span>
            {t("auth.noAccount")}{" "}
            <Link href={`/signup${sp.next ? `?next=${encodeURIComponent(sp.next)}` : ""}`} className="text-teal-700 underline">
              {t("auth.signup")}
            </Link>
          </span>
        </div>
      </Card>
      <p className="mt-4 text-xs text-ink-muted">{t("auth.simulated")}</p>
    </PublicShell>
  );
}
