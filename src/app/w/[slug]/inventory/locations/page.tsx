import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { MapPin } from "lucide-react";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { listCampuses } from "@/server/services/campuses";
import { listLocations } from "@/server/services/inventory";
import { ItemLine } from "../../library/parts";
import { archiveLocationAction, createLocationAction, renameLocationAction } from "../actions";
import { InventoryOff, InventoryTabs } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("inventory.locations.title") };
}

/** Where things are kept: store rooms, labs, offices. */
export default async function LocationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "inventory")) return <InventoryOff t={t} />;
  if (!can(ctx, "inventory.manage")) notFound();
  const [rows, campuses] = await Promise.all([listLocations(ctx, { archived: true }), listCampuses(ctx)]);
  const options = campuses.filter((c) => inCampusScope(ctx, "inventory.manage", c.id)).map((c) => ({ value: c.id, label: c.name }));
  return (
    <>
      <PageHeader title={t("inventory.locations.title")} description={t("inventory.locations.intro")} />
      <InventoryTabs slug={slug} active="locations" mine={ctx.isEmployee} t={t} />
      <div className="space-y-5">
        <Card>
          <CardHeader title={t("inventory.locations.add")} />
          <ActionForm action={createLocationAction} resetOnSuccess successMessage={t("inventory.locations.added")} className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="requestKey" value={randomUUID()} />
            <TextField name="name" label={t("inventory.locations.name")} required maxLength={80} />
            <SelectField name="campusId" label={t("label.campus")} required options={options} defaultValue={options[0]?.value} />
            <div className="sm:col-span-2">
              <SubmitButton>{t("inventory.locations.add")}</SubmitButton>
            </div>
          </ActionForm>
        </Card>
        <Card>
          <CardHeader title={t("inventory.locations.list")} />
          {rows.length === 0 ? (
            <EmptyState icon={MapPin} title={t("inventory.locations.none")} body={t("inventory.locations.neededBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((l) => (
                <li key={l.id} className="space-y-2 px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <ItemLine title={l.name} facts={[l.campus_name, t("inventory.locations.stockItems", { n: l.stock_items }), t("inventory.locations.equipment", { n: l.equipment })]} />
                    {l.archived_at && <Badge>{t("inventory.items.archived")}</Badge>}
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    {!l.archived_at && (
                      <details className="w-full sm:w-auto">
                        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">{t("inventory.locations.rename")}</summary>
                        <ActionForm action={renameLocationAction} successMessage={t("common.saved")} className="space-y-3 pt-2">
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="locationId" value={l.id} />
                          <TextField name="name" label={t("inventory.locations.name")} required maxLength={80} defaultValue={l.name} />
                          <SubmitButton variant="secondary">{t("common.save")}</SubmitButton>
                        </ActionForm>
                      </details>
                    )}
                    <ActionButton
                      action={archiveLocationAction}
                      variant="ghost"
                      size="md"
                      confirm={l.archived_at ? undefined : t("inventory.locations.archiveConfirm")}
                      hidden={{ slug, locationId: l.id, archived: l.archived_at ? "0" : "1" }}
                    >
                      {t(l.archived_at ? "inventory.items.restore" : "inventory.items.archive")}
                    </ActionButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
