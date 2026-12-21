// Change history of a person record: what changed, when, and which staff member did it.
import { Clock3, History } from "lucide-react";
import { Card, CardHeader, EmptyState } from "@/components/ui";
import type { TFn } from "@/lib/i18n";
import { fieldLabel, fmtDate, fmtDateTime } from "./people-ui";

export function HistoryCard({
  history,
  sectionNames,
  t,
  locale,
  tz,
}: {
  history: { id: string; action: string; details: Record<string, unknown>; actor_name: string | null; created_at: Date }[];
  sectionNames: Map<string, string>;
  t: TFn;
  locale: string;
  tz: string;
}) {
  return (
    <Card>
      <CardHeader title={t("people.history.title")} description={t("people.history.intro")} />
      {history.length === 0 ? (
        <EmptyState icon={History} title={t("people.history.empty")} />
      ) : (
        <ol className="divide-y divide-line">
          {history.map((h) => (
            <li key={h.id} className="px-4 py-3 text-sm sm:px-5">
              <p className="font-medium text-ink">{historyLabel(t, h.action)}</p>
              <HistoryDetails details={h.details} sectionNames={sectionNames} t={t} locale={locale} />
              <p className="mt-0.5 text-xs text-ink-muted">
                <Clock3 aria-hidden className="mr-1 inline h-3 w-3" />
                {fmtDateTime(h.created_at, locale, tz)} · {t("people.history.by", { name: h.actor_name ?? t("people.history.system") })}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function historyLabel(t: TFn, action: string) {
  const k = `people.history.actions.${action.replace(/\./g, "_")}`;
  const v = t(k);
  return v === k ? action : v;
}

function HistoryDetails({ details, sectionNames, t, locale }: { details: Record<string, unknown>; sectionNames: Map<string, string>; t: TFn; locale: string }) {
  const d = details ?? {};
  const parts: string[] = [];
  if (Array.isArray(d.changes)) parts.push(t("people.history.changed", { fields: (d.changes as { field: string }[]).map((c) => fieldLabel(t, c.field)).join(", ") }));
  if (Array.isArray(d.fields) && d.fields.length) parts.push(t("people.history.changed", { fields: (d.fields as string[]).map((f) => fieldLabel(t, f)).join(", ") }));
  if (typeof d.sectionId === "string" && sectionNames.has(d.sectionId)) parts.push(sectionNames.get(d.sectionId)!);
  if (typeof d.from === "string" && typeof d.to === "string" && sectionNames.has(d.from))
    parts.push(`${sectionNames.get(d.from)} → ${sectionNames.get(d.to) ?? "—"}`);
  if (typeof d.startDate === "string") parts.push(t("people.history.fromDate", { date: fmtDate(d.startDate, locale) }));
  if (typeof d.effectiveDate === "string") parts.push(t("people.history.effective", { date: fmtDate(d.effectiveDate, locale) }));
  if (typeof d.endDate === "string") parts.push(t("people.history.until", { date: fmtDate(d.endDate, locale) }));
  if (typeof d.source === "string" && d.source.startsWith("import:")) parts.push(t("people.history.viaImport"));
  if (typeof d.reason === "string" && d.reason) parts.push(t("people.history.reason", { reason: d.reason }));
  if (!parts.length) return null;
  return <p className="text-ink-muted">{parts.join(" · ")}</p>;
}

