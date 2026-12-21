import { PublicShell } from "@/components/brand";
import { Alert, LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";
import { verifyEmail } from "@/server/services/accounts";
import { getCurrentUser } from "@/server/auth/session";

export const metadata = { title: "Verify email" };

export default async function Verify({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const t = await getT();
  const ok = token ? await verifyEmail(token) : false;
  const user = await getCurrentUser();
  return (
    <PublicShell>
      <h1 className="mb-6 text-2xl font-semibold text-navy-900">{t("auth.verifyTitle")}</h1>
      {ok ? <Alert tone="success">{t("auth.verifySuccess")}</Alert> : <Alert tone="error">{t("auth.verifyFailed")}</Alert>}
      <LinkButton href={user ? "/home" : "/signin"} className="mt-6">
        {t("common.continue")}
      </LinkButton>
    </PublicShell>
  );
}
