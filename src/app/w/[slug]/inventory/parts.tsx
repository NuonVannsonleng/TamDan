// Shared pieces of the inventory screens (server-safe, no hooks).
import { AlertTriangle, Archive, CalendarClock, CheckCircle2, CircleHelp, ShieldOff, UserCheck, Wrench, type LucideIcon } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, type BadgeTone } from "@/components/ui";
import type { Locale, TFn } from "@/lib/i18n";
import type { AssetRow, AssetStatus } from "@/server/services/inventory";
import { fmtDate } from "../attendance/format";
import { PillNav } from "../library/parts";

export function InventoryOff({ t }: { t: TFn }) {
  return (
    <>
      <PageHeader title={t("inventory.title")} />
      <Card>
        <EmptyState icon={ShieldOff} title={t("inventory.off.title")} body={t("inventory.off.body")} />
      </Card>
    </>
  );
}

type Tab = "items" | "equipment" | "locations" | "mine";

export function InventoryTabs({ slug, active, mine, t }: { slug: string; active: Tab; mine: boolean; t: TFn }) {
  const base = `/w/${slug}/inventory`;
  const tabs: [Tab, string][] = [
    ["items", base],
    ["equipment", `${base}/equipment`],
    ["locations", `${base}/locations`],
  ];
  if (mine) tabs.push(["mine", `${base}/mine`]);
  return <PillNav label={t("inventory.tabs.label")} items={tabs.map(([key, href]) => ({ key, href, label: t(`inventory.tabs.${key}`) }))} active={active} />;
}

const STATUS: Record<AssetStatus | "assigned", { tone: BadgeTone; icon: LucideIcon }> = {
  in_service: { tone: "ok", icon: CheckCircle2 },
  assigned: { tone: "navy", icon: UserCheck },
  repair: { tone: "warn", icon: Wrench },
  lost: { tone: "danger", icon: CircleHelp },
  retired: { tone: "neutral", icon: Archive },
};
/** "With someone" is derived from the open assignment. */
export function AssetBadge({ asset, t }: { asset: Pick<AssetRow, "status" | "assignment">; t: TFn }) {
  const s = asset.assignment ? "assigned" : asset.status;
  return (
    <Badge tone={STATUS[s].tone} icon={STATUS[s].icon}>
      {t(`inventory.status.${s}`)}
    </Badge>
  );
}

export function ReturnBadge({ dueOn, daysLate, locale, t }: { dueOn: string | null; daysLate: number; locale: Locale; t: TFn }) {
  if (!dueOn) return null;
  return daysLate > 0 ? (
    <Badge tone="danger" icon={AlertTriangle}>
      {t("inventory.assign.daysLate", { n: daysLate })}
    </Badge>
  ) : (
    <Badge tone="neutral" icon={CalendarClock}>
      {t("inventory.assign.due", { date: fmtDate(locale, dueOn) })}
    </Badge>
  );
}

export function LowBadge({ t }: { t: TFn }) {
  return (
    <Badge tone="warn" icon={AlertTriangle}>
      {t("inventory.items.low")}
    </Badge>
  );
}
