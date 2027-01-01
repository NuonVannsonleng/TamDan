// Real KHQR payments on this site: what is set, and whether the bank answers. Shows no secret.
import { Badge, Card, CardHeader } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { fmtDate } from "@/app/w/[slug]/finance/payments/ui";
import { intlLocale } from "@/lib/i18n";
import { getLocale, getT } from "@/server/i18n";
import type { PaymentState } from "@/server/services/live-check";
import { tryBakongAction } from "../actions";
import { TryButton } from "./try-button";

export async function PaymentsCard({ state: s }: { state: PaymentState }) {
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const rows: [string, string][] = [
    ["connection", t(s.connected ? "platform.pay.set" : "platform.pay.notSet")],
    ["token", s.tokenEnds ? fmtDate(s.tokenEnds.toISOString().slice(0, 10), locale) : t("platform.pay.unknown")],
    ["schools", s.schools === "*" ? t("platform.pay.all") : s.schools.join(", ") || t("platform.pay.none")],
    ["max", s.broken ? t("platform.pay.unknown") : s.max ? Object.entries(s.max).map(([c, m]) => formatMoney(m, c)).join(", ") : t("platform.pay.noLimit")],
  ];
  return (
    <Card className="mt-5 max-w-3xl" aria-labelledby="pay-title">
      <CardHeader id="pay-title" title={t("platform.pay.title")} description={t("platform.pay.intro")} actions={<Badge tone={s.on ? "warn" : "neutral"}>{t(s.on ? "platform.pay.on" : "platform.pay.off")}</Badge>} />
      <dl className="grid gap-x-6 gap-y-3 px-4 py-4 text-sm sm:grid-cols-2 sm:px-5">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-ink-muted">{t(`platform.pay.${k}`)}</dt>
            <dd className="break-words font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-3 border-t border-line p-4 sm:p-5">
        {s.problem && (s.on || s.connected) && <p className="text-sm font-medium text-warn">{t(`platform.pay.problem.${s.problem}`)}</p>}
        {s.connected ? <TryButton texts="platform.pay" good="ok" action={tryBakongAction} /> : <p className="text-sm text-ink-muted">{t("platform.pay.first")}</p>}
      </div>
    </Card>
  );
}
