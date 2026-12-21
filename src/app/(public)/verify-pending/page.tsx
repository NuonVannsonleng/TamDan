import { redirect } from "next/navigation";
import { PublicShell } from "@/components/brand";
import { Alert, Card, LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";
import { getCurrentUser } from "@/server/auth/session";
import { devToolsEnabled } from "@/server/auth/mail";
import { ResendVerification, DevInboxHint } from "../forms";

export const metadata = { title: "Check your inbox" };

export default async function VerifyPending({ searchParams }: { searchParams: Promise<{ next?: string; sent?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const user = await getCurrentUser();
  if (user?.email_verified_at) redirect(sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/home");
  return (
    <PublicShell>
      <h1 className="mb-6 text-2xl font-semibold text-navy-900">{t("auth.verifyTitle")}</h1>
      <Card className="space-y-4 p-5">
        {user ? <p>{t("auth.verifyBody", { email: user.email })}</p> : <Alert tone="info">{t("auth.signupSent")}</Alert>}
        {user && <ResendVerification />}
        {devToolsEnabled() && <DevInboxHint />}
        <LinkButton href={sp.next && sp.next.startsWith("/") ? sp.next : "/home"} variant="secondary">
          {t("common.continue")}
        </LinkButton>
      </Card>
    </PublicShell>
  );
}
