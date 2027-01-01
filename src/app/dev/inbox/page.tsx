import { notFound } from "next/navigation";
import { Inbox } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Alert, Card, EmptyState } from "@/components/ui";
import { getT } from "@/server/i18n";
import { devToolsEnabled } from "@/server/auth/mail";
import { systemQuery } from "@/server/db";

export const dynamic = "force-dynamic";
export const metadata = { title: "Test inbox", robots: { index: false } };

/** LOCAL DEVELOPMENT ONLY: simulated mail delivery. 404 unless TAMDAN_DEV_TOOLS=1 outside production. */
export default async function DevInbox({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  if (!devToolsEnabled()) notFound();
  const { to } = await searchParams;
  const t = await getT();
  const msgs = await systemQuery<{ id: string; to_email: string; subject: string; body: string; link: string | null; params: Record<string, string>; channel: "email" | "message" | "telegram"; created_at: Date }>(
    "select id, to_email, subject, body, link, params, channel, created_at from dev_outbox where ($1::text is null or to_email = lower($1)) order by created_at desc limit 100",
    [to ?? null],
  );
  return (
    <PublicShell wide>
      <h1 className="mb-2 text-2xl font-semibold text-heading">{t("dev.inbox")}</h1>
      <Alert tone="warning" className="mb-4">
        {t("dev.inboxIntro")}
      </Alert>
      <form className="mb-4 flex gap-2">
        <label htmlFor="to" className="sr-only">
          {t("common.email")}
        </label>
        <input id="to" name="to" defaultValue={to} placeholder={t("common.email")} className="min-h-11 flex-1 rounded-lg border border-field bg-card px-3 text-sm" />
        <button className="rounded-lg border border-line bg-card px-4 text-sm">{t("common.filter")}</button>
      </form>
      <Card>
        {msgs.length === 0 ? (
          <EmptyState icon={Inbox} title={t("dev.inboxEmpty")} />
        ) : (
          <ul className="divide-y divide-line">
            {msgs.map((m) => (
              <li key={m.id} className="px-4 py-3" data-testid="dev-mail">
                <p className="text-xs text-ink-muted">
                  {new Date(m.created_at).toISOString().replace("T", " ").slice(0, 19)} UTC · {t(`dev.channel.${m.channel}`)} · {m.to_email}
                </p>
                <p className="font-medium">{t(m.subject, m.params)}</p>
                <p className="whitespace-pre-wrap break-words text-sm text-ink-muted">{t(m.body, m.params)}</p>
                {m.link && (
                  <a href={m.link} className="mt-1 inline-block break-all text-sm text-brand-700 underline">
                    {t("dev.openLink")}: {m.link}
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PublicShell>
  );
}
