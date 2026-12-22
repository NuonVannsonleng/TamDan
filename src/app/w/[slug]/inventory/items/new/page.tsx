import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { ActionForm, SelectField, SubmitButton } from "@/components/form";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listItems } from "@/server/services/inventory";
import { createItemAction } from "../../actions";
import { InventoryOff } from "../../parts";
import { ItemFields } from "../item-fields";

export async function generateMetadata() {
  return { title: (await getT())("inventory.items.add") };
}

export default async function NewItemPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "inventory")) return <InventoryOff t={t} />;
  if (!can(ctx, "inventory.manage")) notFound();
  const { categories } = await listItems(ctx);
  const base = `/w/${slug}/inventory`;
  // Becomes the item's id: sending this form twice adds one item.
  const id = randomUUID();
  return (
    <>
      <PageHeader title={t("inventory.items.add")} back={{ href: base, label: t("inventory.title") }} />
      <Card className="max-w-3xl p-4 sm:p-5">
        <ActionForm action={createItemAction} redirectTo={`${base}/items/${id}`} className="space-y-5">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="requestKey" value={id} />
          <SelectField
            name="kind"
            label={t("inventory.field.kind")}
            hint={t("inventory.field.kindHint")}
            required
            options={(["stock", "asset"] as const).map((k) => ({ value: k, label: t(`inventory.kind.${k}`) }))}
            defaultValue="stock"
          />
          <ItemFields categories={categories} t={t} />
          <SubmitButton>{t("inventory.items.saveNew")}</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
