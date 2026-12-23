import { Monitor } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Badge, Card, CardHeader, DefList, LinkButton } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { ThemeChoice } from "@/components/theme";
import { getT } from "@/server/i18n";
import { requireUser } from "@/server/auth/session";
import { listSessions } from "@/server/services/accounts";
import { revokeSessionAction, revokeOtherSessionsAction } from "../actions";

export const metadata = { title: "Account" };

export default async function Account() {
  const user = await requireUser("/account");
  const t = await getT();
  const sessions = await listSessions(user.id);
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
