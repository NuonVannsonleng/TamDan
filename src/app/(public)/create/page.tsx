import { PublicShell } from "@/components/brand";
import { Alert, Card, LinkButton } from "@/components/ui";
import { getT, getLocale } from "@/server/i18n";
import { requireUser } from "@/server/auth/session";
import { unfinishedSetups } from "@/server/services/institutions";
import { devToolsEnabled } from "@/server/auth/mail";
import { CreateInstitutionForm, ResendVerification, DevInboxHint } from "../forms";

export const metadata = { title: "Create an institution" };

export default async function CreatePage() {
  const user = await requireUser("/create");
  const t = await getT();
  const unfinished = await unfinishedSetups(user.id);
  return (
    <PublicShell>
      <p className="text-sm font-medium text-brand-700">{t("setup.step", { n: 1 })}</p>
      <h1 className="mb-2 text-2xl font-semibold text-navy-900">{t("create.title")}</h1>
      <p className="mb-6 text-sm text-ink-muted">{t("create.intro")}</p>
      {unfinished.length > 0 && (
        <Alert tone="info" title={t("create.resumeTitle")} className="mb-4">
          <p>{t("create.resumeBody")}</p>
          <ul className="mt-2 space-y-1">
            {unfinished.map((u) => (
              <li key={u.slug}>
                <LinkButton size="sm" variant="secondary" href={`/w/${u.slug}/setup`}>
                  {t("workspaces.resumeSetup")}: {u.name}
                </LinkButton>
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {!user.email_verified_at ? (
        <Card className="space-y-4 p-5">
          <Alert tone="warning">{t("auth.verifyRequired")}</Alert>
          <ResendVerification />
          {devToolsEnabled() && <DevInboxHint />}
        </Card>
      ) : (
        <Card className="p-5">
          <CreateInstitutionForm defaultLanguage={await getLocale()} />
        </Card>
      )}
    </PublicShell>
  );
}
