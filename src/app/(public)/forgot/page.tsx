import { PublicShell } from "@/components/brand";
import { Card } from "@/components/ui";
import { getT } from "@/server/i18n";
import { devToolsEnabled } from "@/server/auth/mail";
import { ForgotForm, DevInboxHint } from "../forms";

export const metadata = { title: "Reset password" };

export default async function Forgot() {
  const t = await getT();
  return (
    <PublicShell>
      <h1 className="mb-2 text-2xl font-semibold text-navy-900">{t("auth.forgotTitle")}</h1>
      <p className="mb-6 text-sm text-ink-muted">{t("auth.forgotBody")}</p>
      <Card className="p-5">
        <ForgotForm />
      </Card>
      {devToolsEnabled() && (
        <div className="mt-4">
          <DevInboxHint />
        </div>
      )}
    </PublicShell>
  );
}
