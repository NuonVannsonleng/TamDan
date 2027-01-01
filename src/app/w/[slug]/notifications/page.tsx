import { CheckCircle2, CircleSlash, History, TriangleAlert } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionButton, ActionForm, SubmitButton, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { CODE_MINUTES, getMyPreferences } from "@/server/services/messaging";
import type { TFn } from "@/lib/i18n";
import { fmtDateTime } from "../attendance/format";
import { MessagingOff, SimulatedNote } from "../messages/parts";
import { telegramMode } from "@/server/services/telegram";
import { confirmCodeAction, disconnectTelegramAction, forgetPhoneAction, pretendTelegramAction, requestCodeAction, setChannelAction } from "./actions";
import { ConnectTelegram } from "./connect-telegram";

export async function generateMetadata() {
  return { title: (await getT())("messaging.mine.title") };
}

function OnOff({ on, t }: { on: boolean; t: TFn }) {
  return (
    <Badge tone={on ? "ok" : "neutral"} icon={on ? CheckCircle2 : CircleSlash}>
      {t(on ? "messaging.mine.on" : "messaging.mine.off")}
    </Badge>
  );
}

function CodeRequest({ slug, label, t }: { slug: string; label: string; t: TFn }) {
  return (
    <ActionForm action={requestCodeAction} className="max-w-sm space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <TextField name="phone" type="tel" autoComplete="tel" inputMode="tel" required maxLength={30} label={label} hint={t("messaging.mine.phoneHint")} />
      <SubmitButton>{t("messaging.mine.sendCode")}</SubmitButton>
    </ActionForm>
  );
}

/** Each member's own choices for this institution. */
export default async function NotificationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "messaging")) return <MessagingOff title={t("messaging.mine.title")} t={t} />;
  const locale = await getLocale();
  const p = await getMyPreferences(ctx);
  const institution = ctx.institution.name;
  const telegram = telegramMode(ctx.institution.is_demo);
  const toggle = (channel: "email" | "message", on: boolean) => (
    <ActionButton action={setChannelAction} hidden={{ slug, channel, on: String(!on) }} variant={on ? "secondary" : "primary"} size="md">
      {t(on ? "messaging.mine.turnOff" : "messaging.mine.turnOn")}
    </ActionButton>
  );
  return (
    <>
      <PageHeader title={t("messaging.mine.title")} description={t("messaging.mine.intro", { institution })} />
      <SimulatedNote t={t} demo={ctx.institution.is_demo} />
      <div className="max-w-3xl space-y-5">
        <div className="space-y-2 text-sm text-ink">
          <p>{t("messaging.mine.about", { institution })}</p>
          <p className="text-ink-muted">{t("messaging.mine.accountEmails")}</p>
        </div>
        <Card aria-labelledby="email-title">
          <CardHeader id="email-title" title={t("messaging.mine.email")} actions={<OnOff on={p.emailEnabled} t={t} />} />
          <div className="space-y-3 p-4 text-sm sm:p-5">
            <p className="break-all text-ink">{t("messaging.mine.emailTo", { email: p.email })}</p>
            {!p.emailVerified && <Alert tone="warning">{t("messaging.mine.emailUnverified")}</Alert>}
            {toggle("email", p.emailEnabled)}
          </div>
        </Card>
        {(telegram || p.telegramSince) && (
          <Card aria-labelledby="telegram-title">
            <CardHeader id="telegram-title" title={t("messaging.channel.telegram")} description={t("messaging.telegram.intro")} actions={<OnOff on={!!p.telegramSince} t={t} />} />
            <div className="space-y-3 p-4 text-sm sm:p-5">
              {p.telegramSince ? (
                <>
                  <p role="status" className="text-ink">{t("messaging.telegram.since", { date: fmtDateTime(locale, p.telegramSince, ctx.institution.timezone) })}</p>
                  <ActionButton action={disconnectTelegramAction} hidden={{ slug }} size="md" confirm={t("messaging.telegram.disconnectConfirm")}>
                    {t("messaging.telegram.disconnect")}
                  </ActionButton>
                </>
              ) : telegram === "telegram" ? (
                <ConnectTelegram slug={slug} />
              ) : (
                <>
                  <p className="text-ink">{t("messaging.telegram.testHint")}</p>
                  <ActionButton action={pretendTelegramAction} hidden={{ slug }} variant="primary" size="md">
                    {t("messaging.telegram.pretend")}
                  </ActionButton>
                </>
              )}
              <p className="text-ink-muted">{t("messaging.telegram.privacy")}</p>
            </div>
          </Card>
        )}
        <Card aria-labelledby="phone-title">
          <CardHeader id="phone-title" title={t("messaging.mine.message")} description={t("messaging.mine.messageIntro")} actions={<OnOff on={p.messageEnabled} t={t} />} />
          <div className="space-y-4 p-4 text-sm sm:p-5">
            {p.phone && (
              <p className="flex flex-wrap items-center gap-2 text-ink">
                <span>
                  {t("messaging.mine.number")}: <span className="font-medium tabular-nums">{p.phone}</span>
                </span>
                <Badge tone={p.phoneConfirmed ? "ok" : "warn"} icon={p.phoneConfirmed ? CheckCircle2 : TriangleAlert}>
                  {t(p.phoneConfirmed ? "messaging.mine.confirmed" : "messaging.mine.notConfirmed")}
                </Badge>
              </p>
            )}
            {p.phoneConfirmed && toggle("message", p.messageEnabled)}
            {p.phone && !p.phoneConfirmed && p.codeWaiting && (
              <ActionForm action={confirmCodeAction} className="max-w-sm space-y-3">
                <input type="hidden" name="slug" value={slug} />
                <p className="text-ink">{t("messaging.mine.codeSent", { phone: p.phone, minutes: CODE_MINUTES })}</p>
                <TextField name="code" label={t("messaging.mine.code")} required inputMode="numeric" autoComplete="one-time-code" maxLength={8} />
                <SubmitButton>{t("messaging.mine.confirm")}</SubmitButton>
              </ActionForm>
            )}
            {p.phone && !p.phoneConfirmed && (
              <ActionButton action={requestCodeAction} hidden={{ slug, phone: p.phone }} variant={p.codeWaiting ? "secondary" : "primary"} size="md">
                {t("messaging.mine.again")}
              </ActionButton>
            )}
            {p.phone ? (
              <>
                <details>
                  <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700 hover:underline">{t("messaging.mine.changeNumber")}</summary>
                  <p className="mb-3 mt-1 text-ink-muted">{t("messaging.mine.changeHint")}</p>
                  <CodeRequest key={p.phone} slug={slug} label={t("messaging.mine.phone")} t={t} />
                </details>
                <ActionButton action={forgetPhoneAction} hidden={{ slug }} variant="ghost" size="md" confirm={t("messaging.mine.removeConfirm")}>
                  {t("messaging.mine.remove")}
                </ActionButton>
              </>
            ) : (
              <CodeRequest slug={slug} label={t("messaging.mine.phone")} t={t} />
            )}
          </div>
        </Card>
        <Card aria-labelledby="history-title">
          <CardHeader id="history-title" title={t("messaging.mine.history")} description={t("messaging.mine.historyIntro")} />
          {p.history.length ? (
            <ul className="divide-y divide-line text-sm">
              {p.history.map((h) => (
                <li key={h.id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2.5 sm:px-5">
                  <span className="text-ink">{t(`messaging.mine.event.${h.channel}.${h.action}`)}</span>
                  <time dateTime={new Date(h.created_at).toISOString()} className="text-ink-muted">
                    {fmtDateTime(locale, h.created_at, ctx.institution.timezone)}
                  </time>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={History} title={t("messaging.mine.historyEmpty")} />
          )}
        </Card>
      </div>
    </>
  );
}
