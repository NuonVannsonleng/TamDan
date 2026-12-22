"use client";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { useT } from "@/components/i18n";
import type { Direction } from "@/server/services/transport";
import { cancelTripAction } from "../actions";

/** Cancel one trip. Without a fixed trip, the day and direction are chosen here. */
export function CancelTripForm({ slug, routeId, trip, today, lastDay }: { slug: string; routeId: string; trip?: { date: string; direction: Direction; version: number }; today?: string; lastDay?: string }) {
  const t = useT();
  return (
    <ActionForm action={cancelTripAction} confirm={t("transport.trip.cancelConfirm")} successMessage={t("transport.trip.cancelDone")} resetOnSuccess className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="routeId" value={routeId} />
      {trip ? (
        <>
          <input type="hidden" name="date" value={trip.date} />
          <input type="hidden" name="direction" value={trip.direction} />
          <input type="hidden" name="version" value={trip.version} />
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField type="date" name="date" label={t("transport.trip.date")} required defaultValue={today} min={today} max={lastDay} />
          <SelectField name="direction" label={t("transport.rider.directions")} required options={(["to_school", "home"] as const).map((d) => ({ value: d, label: t(`transport.direction.${d}`) }))} />
        </div>
      )}
      <TextareaField name="reason" label={t("transport.trip.cancelReason")} hint={t("transport.trip.cancelReasonHint")} required maxLength={300} />
      <SubmitButton variant="danger" className="w-full sm:w-auto">
        {t("transport.trip.cancelSave")}
      </SubmitButton>
    </ActionForm>
  );
}
