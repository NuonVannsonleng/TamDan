"use client";
// Steps of one stay. `version` tells the server which state the person was looking at.
import { useState, type ReactNode } from "react";
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from "@/components/form";
import { PersonPicker } from "@/components/person-picker";
import { useT } from "@/components/i18n";
import type { ButtonVariant } from "@/components/ui";
import { cancelReservationAction, changeEndAction, checkInAction, checkOutAction, moveStayAction, reserveBedAction, searchResidentsAction } from "./actions";

export interface RoomOption {
  id: string;
  name: string;
  dormitory: string;
  free: number;
  beds: number;
}
export interface StayRef {
  slug: string;
  stayId: string;
  version: number;
}

function RoomSelect({ rooms, label, initial }: { rooms: RoomOption[]; label: string; initial?: string }) {
  const t = useT();
  return (
    <SelectField
      name="roomId"
      label={label}
      required
      defaultValue={rooms.some((r) => r.id === initial) ? initial : ""}
      placeholder={t("dormitories.assign.choose")}
      hint={t("dormitories.assign.rooms", { n: rooms.length })}
      options={rooms.map((r) => ({ value: r.id, label: `${r.dormitory}, ${r.name} (${t("dormitories.beds.freeOf", { free: r.free, beds: r.beds })})` }))}
    />
  );
}

const stayHref = (slug: string) => (d: unknown) => `/w/${slug}/dormitories/stays/${(d as { id: string }).id}`;

/**
 * One request key per opened form: pressing twice or retrying never makes a second stay. The page
 * makes the key; the form keeps its first one when the page is read again.
 */
function RequestKey({ value }: { value: string }) {
  const [key] = useState(value);
  return <input type="hidden" name="requestKey" value={key} />;
}

export function ReserveForm({ slug, requestKey, rooms, roomId, start, end, canCheckIn }: { slug: string; requestKey: string; rooms: RoomOption[]; roomId?: string; start: string; end: string; canCheckIn: boolean }) {
  const t = useT();
  return (
    <ActionForm action={reserveBedAction} redirectTo={stayHref(slug)} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <RequestKey value={requestKey} />
      <input type="hidden" name="startDate" value={start} />
      <input type="hidden" name="endDate" value={end} />
      <PersonPicker name="personId" label={t("dormitories.assign.learner")} search={(q) => searchResidentsAction(slug, q)} />
      <RoomSelect rooms={rooms} label={t("dormitories.assign.room")} initial={roomId} />
      {canCheckIn && <CheckboxField name="checkIn" label={t("dormitories.assign.checkIn")} />}
      <SubmitButton className="w-full sm:w-auto">{t("dormitories.assign.save")}</SubmitButton>
    </ActionForm>
  );
}

type Submit = Parameters<typeof ActionForm>[0]["action"];
function StepForm({ stay, action, button, variant = "primary", confirm, redirect, children }: { stay: StayRef; action: Submit; button: string; variant?: ButtonVariant; confirm?: string; redirect?: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <ActionForm action={action} confirm={confirm} successMessage={t("common.saved")} redirectTo={redirect ? stayHref(stay.slug) : undefined} className="space-y-4">
      <input type="hidden" name="slug" value={stay.slug} />
      <input type="hidden" name="stayId" value={stay.stayId} />
      <input type="hidden" name="version" value={stay.version} />
      {children}
      <SubmitButton variant={variant} className="w-full sm:w-auto">
        {button}
      </SubmitButton>
    </ActionForm>
  );
}

export function CheckInForm({ stay, today }: { stay: StayRef; today: string }) {
  const t = useT();
  return (
    <StepForm stay={stay} action={checkInAction} button={t("dormitories.stay.checkIn")}>
      <TextField type="date" name="date" label={t("dormitories.stay.arrived")} required defaultValue={today} max={today} />
    </StepForm>
  );
}

export function EndDateForm({ stay, end }: { stay: StayRef; end: string }) {
  const t = useT();
  return (
    <StepForm stay={stay} action={changeEndAction} button={t("dormitories.stay.saveEnd")}>
      <TextField type="date" name="endDate" label={t("dormitories.stay.lastDay")} defaultValue={end} />
    </StepForm>
  );
}

export function CheckOutForm({ stay, today, min }: { stay: StayRef; today: string; min: string }) {
  const t = useT();
  return (
    <StepForm stay={stay} action={checkOutAction} button={t("dormitories.stay.checkOut")} variant="danger" confirm={t("dormitories.stay.checkOutConfirm")}>
      <TextField type="date" name="date" label={t("dormitories.stay.left")} required defaultValue={today} min={min} max={today} />
      <TextField name="reason" label={t("dormitories.stay.reason")} maxLength={300} />
    </StepForm>
  );
}

export function CancelForm({ stay }: { stay: StayRef }) {
  const t = useT();
  return (
    <StepForm stay={stay} action={cancelReservationAction} button={t("dormitories.stay.cancel")} variant="danger" confirm={t("dormitories.stay.cancelConfirm")}>
      <TextField name="reason" label={t("dormitories.stay.reason")} maxLength={300} />
    </StepForm>
  );
}

export function MoveForm({ stay, requestKey, rooms, date, end, living, today, min }: { stay: StayRef; requestKey: string; rooms: RoomOption[]; date: string; end: string; living: boolean; today: string; min?: string }) {
  const t = useT();
  return (
    <StepForm stay={stay} action={moveStayAction} button={t("dormitories.stay.moveSave")} redirect>
      <RequestKey value={requestKey} />
      <RoomSelect rooms={rooms} label={t("dormitories.stay.newRoom")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField type="date" name="date" label={t(living ? "dormitories.stay.moveDay" : "dormitories.stay.moveStart")} required defaultValue={date} min={min} max={living ? today : undefined} />
        <TextField type="date" name="endDate" label={t("dormitories.stay.lastDay")} hint={t("dormitories.assign.endHint")} defaultValue={end} />
      </div>
      <TextField name="reason" label={t("dormitories.stay.reason")} maxLength={300} />
    </StepForm>
  );
}
