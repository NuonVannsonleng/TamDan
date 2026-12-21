import Link from "next/link";
import { PublicShell } from "@/components/brand";
import { Card } from "@/components/ui";
import { getT } from "@/server/i18n";
import { invitedEmailFor } from "../invite-email";
import { SignUpForm } from "../forms";

export const metadata = { title: "Create account" };

export default async function SignUp({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  return (
    <PublicShell>
      <h1 className="mb-6 text-2xl font-semibold text-navy-900">{t("auth.signupTitle")}</h1>
      <Card className="p-5">
        <SignUpForm next={sp.next} email={await invitedEmailFor(sp.next)} />
        <p className="mt-4 text-sm">
          {t("auth.haveAccount")}{" "}
          <Link href={`/signin${sp.next ? `?next=${encodeURIComponent(sp.next)}` : ""}`} className="text-teal-700 underline">
            {t("auth.signin")}
          </Link>
        </p>
      </Card>
    </PublicShell>
  );
}
