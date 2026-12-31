import { Monitor, ShieldCheck } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Badge, Card, CardHeader, DefList, LinkButton } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { ThemeChoice } from "@/components/theme";
import { getT } from "@/server/i18n";
import { requireUser } from "@/server/auth/session";
import { listSessions } from "@/server/services/accounts";
import { twoStepClosed, twoStepState } from "@/server/services/two-step";
import { revokeSessionAction, revokeOtherSessionsAction } from "../actions";

export const metadata = { title: "Account" };

export default async function Account() {
  const user = await requireUser("/account");
  const t = await getT();
  const [sessions, twoStep] = await Promise.all([listSessions(user.id), twoStepState(user.id)]);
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
        <LinkButton href="/home" variant="secondary">
          {t("workspaces.title")}
        </LinkButton>
      </div>
    </PublicShell>
  );
}
