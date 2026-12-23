import { Alert, LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";
import { AuthScene } from "../auth-scene";
import { SceneLine } from "../scene-line";
import { ResetForm } from "../forms";

export const metadata = { title: "New password" };

export default async function Reset({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const t = await getT();
  return (
    <AuthScene
      intro={<SceneLine title={t("welcome.title")} body={t("welcome.body")} />}
      card={
        <>
          <h1 className="mb-4 text-xl font-semibold tracking-tight text-navy-900">{t("auth.resetTitle")}</h1>
          {token ? (
            <ResetForm token={token} />
          ) : (
            <>
              <Alert tone="error">{t("error.tokenInvalid")}</Alert>
              <LinkButton href="/forgot" variant="secondary" className="mt-4 w-full">
                {t("auth.sendReset")}
              </LinkButton>
            </>
          )}
        </>
      }
    />
  );
}
