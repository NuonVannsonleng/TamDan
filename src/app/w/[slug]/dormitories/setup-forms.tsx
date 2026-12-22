"use client";
// Dormitories and rooms: the lasting records behind the stays.
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useT } from "@/components/i18n";
import { saveDormitoryAction, saveRoomAction } from "./actions";

export function DormitoryForm({ slug, campuses, dormitory }: { slug: string; campuses: { id: string; name: string }[]; dormitory?: { id: string; name: string; campusId: string; rules: string } }) {
  const t = useT();
  const fixed = dormitory?.campusId ?? (campuses.length === 1 ? campuses[0].id : null);
  return (
    <ActionForm action={saveDormitoryAction} redirectTo={(d) => `/w/${slug}/dormitories/${(d as { id: string }).id}`} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={dormitory?.id ?? ""} />
      <TextField name="name" label={t("dormitories.dormitory.name")} required maxLength={120} defaultValue={dormitory?.name} />
      {fixed ? <input type="hidden" name="campusId" value={fixed} /> : <SelectField name="campusId" label={t("dormitories.dormitory.campus")} required placeholder="—" options={campuses.map((c) => ({ value: c.id, label: c.name }))} />}
      <TextareaField name="rules" label={t("dormitories.dormitory.rules")} hint={t("dormitories.dormitory.rulesHint")} maxLength={4000} rows={8} defaultValue={dormitory?.rules} />
      <SubmitButton className="w-full sm:w-auto">{t("dormitories.dormitory.save")}</SubmitButton>
    </ActionForm>
  );
}

export function RoomForm({ slug, dormitoryId, room }: { slug: string; dormitoryId: string; room?: { id: string; name: string; floor: string | null; beds: number } }) {
  const t = useT();
  return (
    <ActionForm action={saveRoomAction} resetOnSuccess={!room} successMessage={t("common.saved")}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="dormitoryId" value={dormitoryId} />
      <input type="hidden" name="id" value={room?.id ?? ""} />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField name="name" label={t("dormitories.room.name")} required maxLength={60} defaultValue={room?.name} />
        <TextField name="floor" label={t("dormitories.room.floor")} maxLength={40} defaultValue={room?.floor ?? ""} />
        <TextField name="beds" label={t("dormitories.room.beds")} required type="number" inputMode="numeric" min={1} max={100} defaultValue={room?.beds} />
      </div>
      <SubmitButton className="mt-4 w-full sm:w-auto">{t("dormitories.room.save")}</SubmitButton>
    </ActionForm>
  );
}
