import Link from "next/link";
import { getT } from "@/server/i18n";
import { devToolsEnabled } from "@/server/auth/mail";
import { AuthScene } from "../auth-scene";
import { SceneLine } from "../scene-line";
import { ForgotForm, DevInboxHint } from "../forms";
import { Alert } from "@/components/ui";
import { isDemoSite } from "@/server/demo-site";

export const metadata = { title: "Reset password" };

export default async function Forgot() {
  const t = await getT();
  return (
    <AuthScene
      intro={<SceneLine title={t("welcome.title")} body={t("welcome.body")} />}
      card={
        <>
          <h1 className="text-xl font-semibold tracking-tight text-heading">{t("auth.forgotTitle")}</h1>
          <p className="mb-4 mt-1 text-sm text-ink-muted">{t("auth.forgotBody")}</p>
          {isDemoSite() ? <Alert tone="info">{t("demoSite.noReset")}</Alert> : <ForgotForm />}
          <p className="mt-2 text-center">
            <Link href="/signin" className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
              {t("welcome.backToSignin")}
            </Link>
          </p>
          {devToolsEnabled() && <DevInboxHint />}
        </>
      }
    />
  );
}
