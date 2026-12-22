"use client";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { reopenTripAction } from "../../../actions";

export function ReopenForm({ slug, tripId, version }: { slug: string; tripId: string; version: number }) {
  const t = useT();
  return (
    <ActionForm action={reopenTripAction} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="version" value={version} />
      <TextField name="reason" label={t("transport.trip.reopenReason")} hint={t("transport.trip.reopenReasonHint")} required maxLength={300} />
      <SubmitButton variant="secondary" className="w-full sm:w-auto">
        {t("transport.trip.reopenSave")}
      </SubmitButton>
    </ActionForm>
  );
}
