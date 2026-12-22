import { TextField } from "@/components/form";
import type { TFn } from "@/lib/i18n";
import type { ItemRow } from "@/server/services/inventory";

/** The fields of an item, used to add and to edit. The reorder level is only for counted stock. */
export function ItemFields({ v, categories, t }: { v?: ItemRow; categories: string[]; t: TFn }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField name="name" label={t("inventory.field.name")} required maxLength={200} defaultValue={v?.name} className="sm:col-span-2" />
      <TextField name="code" label={t("inventory.field.code")} maxLength={60} defaultValue={v?.code ?? ""} autoComplete="off" />
      <TextField name="category" label={t("inventory.field.category")} maxLength={80} defaultValue={v?.category ?? ""} list="inventory-categories" autoComplete="off" />
      <TextField name="unit" label={t("inventory.field.unit")} hint={t("inventory.field.unitHint")} maxLength={30} defaultValue={v?.unit ?? t("inventory.field.unitDefault")} />
      {v?.kind !== "asset" && (
        <TextField name="reorderLevel" label={t("inventory.field.reorder")} hint={t("inventory.field.reorderHint")} type="number" inputMode="numeric" min={0} defaultValue={v?.reorder_level ?? ""} />
      )}
      <datalist id="inventory-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </div>
  );
}
