import { Download, Monitor, ShieldCheck } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Alert, Badge, buttonClass, Card, CardHeader, DefList, LinkButton } from "@/components/ui";
import { ActionButton, ActionForm, CheckboxField, SubmitButton, TextField } from "@/components/form";
import { ThemeChoice } from "@/components/theme";
import { getT } from "@/server/i18n";
import { requireUser } from "@/server/auth/session";
import { listSessions } from "@/server/services/accounts";
import { twoStepClosed, twoStepState } from "@/server/services/two-step";
import { deleteBlockers } from "@/server/services/account-data";
import { deleteAccountAction, revokeSessionAction, revokeOtherSessionsAction } from "../actions";

export const metadata = { title: "Account" };

export default async function Account() {
  const user = await requireUser("/account");
  const t = await getT();
  const [sessions, twoStep, blockers] = await Promise.all([listSessions(user.id), twoStepState(user.id), deleteBlockers(user.id)]);
  const closed = twoStepClosed();
  return (
    <PublicShell wide>
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-2xl font-semibold text-heading">{t("auth.account")}</h1>
        <Card className="p-5">
          <DefList
            items={[
              [t("auth.displayName"), user.display_name],
              [t("auth.email"), user.email],
            ]}
          />
        </Card>
        <Card className="flex flex-wrap items-center gap-4 p-5">
          <ShieldCheck aria-hidden className={twoStep ? "h-10 w-10 text-ok" : "h-10 w-10 text-ink-muted"} />
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="flex flex-wrap items-center gap-2 font-semibold text-heading">
              {t("twoStep.title")}
              <Badge tone={twoStep ? "ok" : "neutral"}>{t(twoStep ? "twoStep.on" : "twoStep.off")}</Badge>
            </h2>
            <p className="mt-0.5 text-sm text-ink-muted">
              {twoStep ? t("twoStep.codesLeft", { count: twoStep.codesLeft }) : t(closed ? `twoStep.error.${closed}` : "twoStep.intro")}
            </p>
          </div>
          {(twoStep || !closed) && (
            <LinkButton href="/account/two-step" variant={twoStep ? "secondary" : "primary"}>
              {t(twoStep ? "twoStep.manage" : "twoStep.turnOn")}
            </LinkButton>
          )}
        </Card>
        <Card>
          <CardHeader title={t("theme.label")} description={t("theme.hint")} />
          <div className="max-w-sm p-5">
            <ThemeChoice labelled />
          </div>
        </Card>
        <Card>
          <CardHeader
            title={t("auth.sessions")}
            actions={<ActionButton action={revokeOtherSessionsAction}>{t("auth.signOutOthers")}</ActionButton>}
          />
          <ul className="divide-y divide-line">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <Monitor aria-hidden className="h-4 w-4 text-ink-muted" />
                <span className="min-w-0 flex-1 truncate">{s.user_agent || "—"}</span>
                {s.id === user.session_id ? (
                  <Badge tone="brand">{t("auth.thisDevice")}</Badge>
                ) : (
                  <ActionButton action={revokeSessionAction} hidden={{ sessionId: s.id }}>
                    {t("auth.signOutDevice")}
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title={t("privacy.account.copyTitle")} description={t("privacy.account.copyBody")} />
          <div className="flex flex-wrap gap-2 p-5">
            <a href="/api/account/data" download className={buttonClass("secondary")}>
              <Download aria-hidden className="h-4 w-4" />
              {t("privacy.download.page")}
            </a>
            <a href="/api/account/data?format=json" download className={buttonClass("ghost")}>
              {t("privacy.download.json")}
            </a>
          </div>
        </Card>
        <Card>
          <CardHeader title={t("privacy.account.deleteTitle")} description={t("privacy.account.deleteBody")} />
          <div className="p-5">
            {blockers.length > 0 ? (
              <Alert tone="info">
                {blockers.map((b) => (
                  <p key={b.institution ?? b.key}>{b.institution ? t("privacy.account.lastOwnerOf", { institution: b.institution }) : t(b.key)}</p>
                ))}
              </Alert>
            ) : (
              <details>
                <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-danger">{t("privacy.account.deleteOpen")}</summary>
                <ActionForm action={deleteAccountAction} redirectTo="/" refresh={false} successMessage={t("privacy.account.deleted")} className="mt-3 max-w-sm space-y-4">
                  <TextField name="password" type="password" autoComplete="current-password" label={t("auth.password")} required />
                  {twoStep && <TextField name="code" autoComplete="one-time-code" label={t("privacy.account.code")} required />}
                  <CheckboxField name="understood" label={t("privacy.account.understood")} required />
                  <SubmitButton variant="danger">{t("privacy.account.deleteButton")}</SubmitButton>
                </ActionForm>
              </details>
            )}
          </div>
        </Card>
        <LinkButton href="/home" variant="secondary">
          {t("workspaces.title")}
        </LinkButton>
      </div>
    </PublicShell>
  );
}
