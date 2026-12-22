"use client";
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { PersonPicker } from "@/components/person-picker";
import { useT } from "@/components/i18n";
import { Alert } from "@/components/ui";
import type { Directions, PlaceOption } from "@/server/services/transport";
import { assignRiderAction, cancelRiderAction, endRiderAction, moveRiderAction, searchRidersAction } from "../actions";

interface PlaceValues {
  routeId: string;
  stopId: string;
  directions: Directions;
  startDate: string;
  endDate: string;
}

/** Route, stop, direction and dates. The seats shown are a guide; the server checks every date. */
function PlaceFields({ routes, initial, today }: { routes: PlaceOption[]; initial: PlaceValues; today: string }) {
  const t = useT();
  const [routeId, setRouteId] = useState(initial.routeId);
  const [stopId, setStopId] = useState(initial.stopId);
  const route = routes.find((r) => r.id === routeId);
  const manyCampuses = new Set(routes.map((r) => r.campus_name)).size > 1;
  const times = (s: PlaceOption["stops"][number]) => [s.pickup_time, s.dropoff_time].map((x) => x ?? "–").join(" / ");
  return (
    <>
      <SelectField
        name="routeId"
        label={t("transport.rider.route")}
        required
        value={routeId}
        onChange={(e) => {
          setRouteId(e.target.value);
          setStopId("");
        }}
        placeholder={t("transport.rider.routeChoose")}
        options={routes.map((r) => ({ value: r.id, label: manyCampuses ? t("transport.rider.routeOption", { name: r.name, campus: r.campus_name }) : r.name }))}
      />
      <div aria-live="polite">
        {route && (
          <Alert tone={route.seats === null ? "warning" : "info"}>
            {route.seats === null ? t("transport.rider.routeNoVehicle") : t("transport.rider.routeFree", { in: route.free.to_school, home: route.free.home })}
          </Alert>
        )}
      </div>
      <SelectField
        name="stopId"
        label={t("transport.rider.stop")}
        required
        value={stopId}
        onChange={(e) => setStopId(e.target.value)}
        placeholder={t("transport.rider.stopChoose")}
        options={(route?.stops ?? []).map((s) => ({ value: s.id, label: `${s.name} (${times(s)})` }))}
      />
      <SelectField name="directions" label={t("transport.rider.directions")} required defaultValue={initial.directions} options={(["both", "to_school", "home"] as const).map((d) => ({ value: d, label: t(`transport.direction.${d}`) }))} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField type="date" name="startDate" label={t("transport.rider.start")} required defaultValue={initial.startDate} min={today} />
        <TextField type="date" name="endDate" label={t("transport.rider.end")} hint={t("transport.rider.endHint")} defaultValue={initial.endDate} min={today} />
      </div>
    </>
  );
}

const riderHref = (slug: string) => (d: unknown) => `/w/${slug}/transport/riders/${(d as { id: string }).id}`;

export function AssignForm({ slug, routes, routeId, today }: { slug: string; routes: PlaceOption[]; routeId: string; today: string }) {
  const t = useT();
  return (
    <ActionForm action={assignRiderAction} redirectTo={riderHref(slug)} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <PersonPicker name="personId" label={t("transport.rider.learner")} search={(q) => searchRidersAction(slug, q)} />
      <PlaceFields routes={routes} today={today} initial={{ routeId, stopId: "", directions: "both", startDate: today, endDate: "" }} />
      <SubmitButton className="w-full sm:w-auto">{t("transport.rider.save")}</SubmitButton>
    </ActionForm>
  );
}

function Reason() {
  const t = useT();
  return <TextField name="reason" label={t("transport.rider.reason")} hint={t("transport.rider.reasonHint")} maxLength={300} />;
}

export function MoveForm({ slug, riderId, routes, initial, today }: { slug: string; riderId: string; routes: PlaceOption[]; initial: PlaceValues; today: string }) {
  const t = useT();
  return (
    <ActionForm action={moveRiderAction} redirectTo={riderHref(slug)} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="riderId" value={riderId} />
      <PlaceFields routes={routes} today={today} initial={initial} />
      <Reason />
      <SubmitButton className="w-full sm:w-auto">{t("transport.rider.moveSave")}</SubmitButton>
    </ActionForm>
  );
}

export function EndForm({ slug, riderId, lastDay, min, max }: { slug: string; riderId: string; lastDay: string; min: string; max?: string }) {
  const t = useT();
  return (
    <ActionForm action={endRiderAction} confirm={t("transport.rider.endConfirm")} successMessage={t("common.saved")} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="riderId" value={riderId} />
      <TextField type="date" name="lastDay" label={t("transport.rider.lastDay")} required defaultValue={lastDay} min={min} max={max} />
      <Reason />
      <SubmitButton variant="danger" className="w-full sm:w-auto">
        {t("transport.rider.endSave")}
      </SubmitButton>
    </ActionForm>
  );
}

export function CancelPlaceForm({ slug, riderId }: { slug: string; riderId: string }) {
  const t = useT();
  return (
    <ActionForm action={cancelRiderAction} confirm={t("transport.rider.cancelConfirm")} successMessage={t("common.saved")} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="riderId" value={riderId} />
      <Reason />
      <SubmitButton variant="danger" className="w-full sm:w-auto">
        {t("transport.rider.cancelSave")}
      </SubmitButton>
    </ActionForm>
  );
}
