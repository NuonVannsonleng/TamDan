// Shared pieces of the plan and billing screens (owner, platform operator, public pricing page).
import { Check, CheckCircle2, CircleDashed, Clock3, Gift, Lock, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import type { Locale, TFn } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { PLAN_MODULE_GROUPS, planIncludes } from "@/lib/templates";
import type { PlanState } from "@/server/access/context";
import type { EntryRow, InvoiceRow, PlanRow, SubscriptionEvent } from "@/server/services/subscriptions";
import { Alert, Badge, Card } from "./ui";

export const fmtDay = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));

/** Khmer name when there is one, otherwise the English one. */
export const planName = (p: { nameEn: string | null; nameKm: string | null }, lang: Locale) => (lang === "km" && p.nameKm ? p.nameKm : (p.nameEn ?? ""));
export const rowName = (p: { name_en: string; name_km: string }, lang: Locale) => planName({ nameEn: p.name_en, nameKm: p.name_km }, lang);
export const invoicePlanName = (v: { plan_name_en: string | null; plan_name_km: string | null }, lang: Locale) => planName({ nameEn: v.plan_name_en, nameKm: v.plan_name_km }, lang);

export function PlanStateBadge({ plan, t }: { plan: Pick<PlanState, "kind" | "state">; t: TFn }) {
  if (plan.state === "read_only")
    return (
      <Badge tone="danger" icon={Lock}>
        {t("subscription.state.read_only")}
      </Badge>
    );
  if (plan.state === "grace")
    return (
      <Badge tone="warn" icon={Clock3}>
        {t("subscription.state.grace")}
      </Badge>
    );
  const icon = plan.kind === "trial" ? CircleDashed : plan.kind === "complimentary" ? Gift : CheckCircle2;
  return (
    <Badge tone={plan.kind === "trial" ? "navy" : "ok"} icon={icon}>
      {t(`subscription.state.${plan.kind}`)}
    </Badge>
  );
}

export function InvoiceBadge({ invoice: v, today, t }: { invoice: Pick<InvoiceRow, "status" | "due_on" | "settled_minor">; today: string; t: TFn }) {
  const [tone, icon, key] =
    v.status === "paid"
      ? (["ok", CheckCircle2, "paid"] as const)
      : v.status === "void"
        ? (["neutral", XCircle, "void"] as const)
        : v.due_on < today
          ? (["danger", Clock3, "overdue"] as const)
          : (["warn", Clock3, v.settled_minor > 0 ? "partly" : "open"] as const);
  return (
    <Badge tone={tone} icon={icon}>
      {t(`subscription.invoice.${key}`)}
    </Badge>
  );
}

const count = (n: number | null, t: TFn) => (n === null ? t("subscription.noLimit") : new Intl.NumberFormat("en").format(n));

export function PlanLimits({ plan, t }: { plan: Pick<PlanRow, "student_limit" | "campus_limit" | "modules">; t: TFn }) {
  const groups = PLAN_MODULE_GROUPS.map((g) => ({ key: g.key, n: g.modules.filter((m) => planIncludes(plan.modules, m)).length, of: g.modules.length })).filter((g) => g.n > 0);
  const rows = [
    t("subscription.upToStudents", { n: count(plan.student_limit, t) }),
    t("subscription.upToCampuses", { n: count(plan.campus_limit, t) }),
    t("subscription.group.core"),
    ...groups.map((g) => t(`subscription.group.${g.key}`) + (g.n < g.of ? ` (${t("subscription.partOf", { n: g.n, of: g.of })})` : "")),
  ];
  return (
    <ul className="space-y-1.5 text-sm">
      {rows.map((r) => (
        <li key={r} className="flex gap-2">
          <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
          <span>{r}</span>
        </li>
      ))}
    </ul>
  );
}

export function PlanPrice({ plan, interval, t }: { plan: PlanRow; interval: "month" | "year"; t: TFn }) {
  const minor = interval === "month" ? plan.price_month_minor : plan.price_year_minor;
  return (
    <p className="mt-2">
      <span className="text-2xl font-semibold tabular-nums text-ink">{minor === 0 ? t("subscription.freePrice") : formatMoney(minor, plan.currency)}</span>
      {minor > 0 && <span className="block text-sm text-ink-muted">{t(`subscription.per.${interval}`)}</span>}
    </p>
  );
}

/** The plan without a price list: what it is for, what it includes and what to do next. */
export function CustomPlanCard({ t, headingLevel: H, children }: { t: TFn; headingLevel: "h2" | "h3"; children: ReactNode }) {
  return (
    <Card className="grid gap-5 p-5 lg:grid-cols-[1fr_1fr_auto] lg:items-center lg:gap-8">
      <div>
        <H className="font-semibold">{t("subscription.custom.title")}</H>
        <p className="mt-2 text-2xl font-semibold text-ink">{t("subscription.custom.price")}</p>
        <p className="mt-1 text-sm text-ink-muted">{t("subscription.custom.body")}</p>
      </div>
      <ul className="space-y-1.5 text-sm">
        {["size", "services", "agreed"].map((k) => (
          <li key={k} className="flex gap-2">
            <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
            <span>{t(`subscription.custom.${k}`)}</span>
          </li>
        ))}
      </ul>
      <div className="lg:max-w-64">{children}</div>
    </Card>
  );
}

const VOID_CODES = ["replaced", "withdrawn", "not_renewing", "not_paid_in_time", "complimentary", "payment_reversed"];
/** Automatic reasons are codes; an operator's reason is their own text. */
export const reasonText = (r: string | null, t: TFn) => (r && VOID_CODES.includes(r) ? t(`subscription.voidReason.${r}`) : (r ?? ""));

export function EventList({ events, locale, t, timeZone }: { events: SubscriptionEvent[]; locale: string; t: TFn; timeZone: string }) {
  const at = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone });
  const day = (v: unknown, none = "") => (typeof v === "string" ? fmtDay(v, locale) : none);
  return (
    <ol className="divide-y divide-line">
      {events.map((e) => {
        const d = e.detail as Record<string, string | number | null | undefined>;
        const vars = {
          number: d.number,
          plan: d.plan ?? t("subscription.everything"),
          startsOn: day(d.startsOn),
          to: day(d.to),
          endsOn: day(d.endsOn, t("subscription.openEnded")),
          students: d.students,
          campuses: d.campuses,
          amount: typeof d.amountMinor === "number" ? formatMoney(d.amountMinor, String(d.currency ?? "USD")) : "",
          mail: d.mail ? t(`${d.mail}.subject`) : "",
        };
        const by = e.by_operator ? t("subscription.byTamDan") + (e.actor ? ` (${e.actor})` : "") : (e.actor ?? t("subscription.automatic"));
        return (
          <li key={e.id} className="px-4 py-3 text-sm sm:px-5">
            <p>{t(`subscription.event.${e.kind}`, vars)}</p>
            {typeof d.reason === "string" && (
              <p className="break-words text-ink-muted">
                {t("subscription.reason")}: {reasonText(d.reason, t)}
              </p>
            )}
            <p className="text-xs text-ink-muted">
              {at.format(new Date(e.created_at))} · {by}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

const cell = "border-b border-line py-2 align-top print:border-black";
const amountCell = `${cell} whitespace-nowrap pl-3 text-right tabular-nums`;

/** The issued document. Prints on A4 without the controls around it. */
export function InvoiceDocument({
  invoice: v,
  entries,
  today,
  lang,
  locale,
  t,
  entryAction,
}: {
  invoice: InvoiceRow;
  entries: EntryRow[];
  today: string;
  lang: Locale;
  locale: string;
  t: TFn;
  entryAction?: (e: EntryRow) => ReactNode;
}) {
  const money = (m: number) => formatMoney(m, v.currency);
  const day = (iso: string) => fmtDay(iso, locale);
  const when =
    v.purpose === "upgrade"
      ? t("subscription.invoice.upgradeDays", { days: v.prorated_days, of: v.prorated_of, end: day(v.period_end!) })
      : v.period_start
        ? t("subscription.invoice.period", { from: day(v.period_start), to: day(v.period_end!) })
        : t(`subscription.invoice.startsWhenPaid.${v.billing_interval}`);
  const facts: [string, string][] = [
    [t("subscription.invoice.billedTo"), v.billed_to],
    [t("subscription.invoice.issuedOn"), day(v.issued_on)],
    [t("subscription.invoice.dueOn"), day(v.due_on)],
  ];
  return (
    <article aria-labelledby="invoice-title" className="rounded-2xl border border-line bg-card card-shadow p-4 sm:p-6 print:border-0 print:p-0">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4 print:border-black">
        <div className="min-w-0">
          <p className="break-words font-medium">{v.seller_name}</p>
          {v.seller_details && <p className="whitespace-pre-wrap break-words text-sm text-ink-muted print:text-black">{v.seller_details}</p>}
          <h1 id="invoice-title" className="mt-3 text-xl font-semibold tracking-tight sm:text-2xl">
            {t("subscription.invoice.heading", { number: v.number })}
          </h1>
        </div>
        <InvoiceBadge invoice={v} today={today} t={t} />
      </header>
      {v.status === "void" && (
        <Alert tone="warning" className="mb-5" title={t("subscription.invoice.voidTitle")}>
          {reasonText(v.void_reason, t)}
        </Alert>
      )}
      <dl className="mb-6 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3 print:grid-cols-3">
        {facts.map(([k, x]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs font-medium text-ink-muted print:text-black">{k}</dt>
            <dd className="mt-0.5 break-words">{x}</dd>
          </div>
        ))}
      </dl>
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{t("subscription.invoice.amounts")}</caption>
        <tbody>
          <tr>
            <td className={cell}>
              <p className="font-medium">{t(`subscription.invoice.line.${v.purpose}`, { plan: invoicePlanName(v, lang), interval: t(`subscription.interval.${v.billing_interval}`) })}</p>
              <p className="text-ink-muted print:text-black">{when}</p>
            </td>
            <td className={amountCell}>{money(v.amount_minor)}</td>
          </tr>
          {entries.map((e) => (
            <tr key={e.id}>
              <td className={cell}>
                <p>{[t(`subscription.entry.${e.kind}`), e.method && t(`subscription.method.${e.method}`), e.reversed && t("subscription.entry.reversed")].filter(Boolean).join(" · ")}</p>
                <p className="break-words text-ink-muted print:text-black">{[e.received_on && day(e.received_on), e.reference, e.reason].filter(Boolean).join(" · ")}</p>
                {entryAction?.(e)}
              </td>
              <td className={amountCell}>{money(e.kind === "reversal" ? e.amount_minor : -e.amount_minor)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <th scope="row" className="py-3 text-left">
              {t("subscription.invoice.left")}
            </th>
            <td className="py-3 pl-3 text-right tabular-nums">{money(v.status === "void" ? 0 : v.amount_minor - v.settled_minor)}</td>
          </tr>
        </tbody>
      </table>
      {v.status === "open" && (
        <section className="mt-5 rounded-lg bg-surface p-4 text-sm print:border print:border-black">
          <h2 className="font-semibold">{t("subscription.invoice.howToPay")}</h2>
          <p className="mt-1 whitespace-pre-wrap break-words">{v.payment_instructions || t("subscription.invoice.noInstructions")}</p>
          <p className="mt-2 text-ink-muted print:text-black">{t("subscription.invoice.quote", { number: v.number })}</p>
        </section>
      )}
    </article>
  );
}
