import { notFound } from "next/navigation";
import { PackageCheck } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { myEquipment } from "@/server/services/inventory";
import { fmtDate } from "../../attendance/format";
import { ItemLine } from "../../library/parts";
import { InventoryOff, InventoryTabs, ReturnBadge } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("nav.myEquipment") };
}

/** The equipment an employee holds now, with return dates. */
export default async function MyEquipmentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "inventory")) return <InventoryOff t={t} />;
  if (!ctx.isEmployee) notFound();
  const rows = await myEquipment(ctx);
  return (
    <>
      <PageHeader title={t("nav.myEquipment")} description={t("inventory.mine.intro")} />
      {can(ctx, "inventory.manage") && <InventoryTabs slug={slug} active="mine" mine t={t} />}
      <Card>
        <CardHeader title={t("inventory.mine.list")} />
        {rows.length === 0 ? (
          <EmptyState icon={PackageCheck} title={t("inventory.mine.none")} body={t("inventory.mine.noneBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 sm:px-5">
                <ItemLine title={r.item_name} facts={[r.tag, r.serial_number, t("inventory.assign.since", { date: fmtDate(locale, r.assigned_on) })]} />
                <ReturnBadge dueOn={r.due_on} daysLate={r.days_late} locale={locale} t={t} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
