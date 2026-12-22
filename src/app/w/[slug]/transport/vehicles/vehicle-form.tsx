"use client";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { saveVehicleAction } from "../actions";

export function VehicleForm({ slug, vehicle }: { slug: string; vehicle?: { id: string; name: string; plate: string | null; seats: number } }) {
  const t = useT();
  return (
    <ActionForm action={saveVehicleAction} resetOnSuccess={!vehicle} successMessage={t("common.saved")}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={vehicle?.id ?? ""} />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField name="name" label={t("transport.vehicle.name")} required maxLength={80} defaultValue={vehicle?.name} />
        <TextField name="plate" label={t("transport.vehicle.plate")} maxLength={20} defaultValue={vehicle?.plate ?? ""} />
        <TextField name="seats" label={t("transport.vehicle.seats")} required type="number" inputMode="numeric" min={1} max={200} defaultValue={vehicle?.seats} />
      </div>
      <SubmitButton className="mt-4 w-full sm:w-auto">{t("transport.vehicle.save")}</SubmitButton>
    </ActionForm>
  );
}
