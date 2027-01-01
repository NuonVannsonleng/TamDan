// Real email on this site: what is set, and a test to the operator's own address. Never shows the key.
import { Badge, Card, CardHeader } from "@/components/ui";
import { getT } from "@/server/i18n";
import type { EmailState } from "@/server/services/live-check";
import { tryEmailAction } from "../actions";
import { TryButton } from "./try-button";

export async function EmailCard({ state: s }: { state: EmailState }) {
  const t = await getT();
  const rows: [string, string][] = [
    ["from", s.from ?? t("platform.mail.notSet")],
    ["waiting", String(s.waiting)],
    ["failed", String(s.failed)],
  ];
  return (
    <Card className="mt-5 max-w-3xl" aria-labelledby="mail-title">
      <CardHeader id="mail-title" title={t("platform.mail.title")} description={t("platform.mail.intro")} actions={<Badge tone={s.on ? "warn" : "neutral"}>{t(s.on ? "platform.mail.on" : "platform.mail.off")}</Badge>} />
      <dl className="grid gap-x-6 gap-y-3 px-4 py-4 text-sm sm:grid-cols-3 sm:px-5">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-ink-muted">{t(`platform.mail.${k}`)}</dt>
            <dd className="break-words font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-3 border-t border-line p-4 sm:p-5">
        {s.on && s.from ? <TryButton texts="platform.mail" good="sent" action={tryEmailAction} /> : <p className={s.on ? "text-sm font-medium text-warn" : "text-sm text-ink-muted"}>{t(s.on ? "platform.mail.problem" : "platform.mail.first")}</p>}
      </div>
    </Card>
  );
}
