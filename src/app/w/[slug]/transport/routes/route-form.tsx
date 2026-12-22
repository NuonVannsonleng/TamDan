"use client";
// Route details and its stops. Stops are kept in one list in driving order and sent as JSON.
import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { ActionForm, SelectField, SubmitButton, TextField, TextareaField, inputClass, useFormState } from "@/components/form";
import { PersonPicker, type PersonOption } from "@/components/person-picker";
import { useT } from "@/components/i18n";
import { buttonClass, cx } from "@/components/ui";
import { saveRouteAction, searchStaffAction } from "../actions";

export interface StopDraft {
  id: string;
  name: string;
  pickup: string;
  dropoff: string;
}
export interface RouteDraft {
  id: string;
  version: number;
  name: string;
  campusId: string;
  vehicleId: string;
  note: string;
  driver: PersonOption | null;
  assistant: PersonOption | null;
  stops: StopDraft[];
}

export function RouteForm({ slug, route, campuses, vehicles }: { slug: string; route: RouteDraft | null; campuses: { id: string; name: string }[]; vehicles: { id: string; name: string; seats: number }[] }) {
  const t = useT();
  const search = (q: string) => searchStaffAction(slug, q);
  return (
    <ActionForm action={saveRouteAction} redirectTo={(d) => `/w/${slug}/transport/routes/${(d as { id: string }).id}`} className="space-y-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={route?.id ?? ""} />
      {route && <input type="hidden" name="version" value={route.version} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="name" label={t("transport.route.name")} required maxLength={120} defaultValue={route?.name} />
        {campuses.length === 1 ? (
          <input type="hidden" name="campusId" value={campuses[0].id} />
        ) : (
          <SelectField name="campusId" label={t("transport.route.campus")} required defaultValue={route?.campusId ?? ""} placeholder="—" options={campuses.map((c) => ({ value: c.id, label: c.name }))} />
        )}
        <SelectField
          name="vehicleId"
          label={t("transport.route.vehicle")}
          hint={t("transport.route.vehicleHint")}
          defaultValue={route?.vehicleId ?? ""}
          placeholder={t("transport.route.vehicleNone")}
          options={vehicles.map((v) => ({ value: v.id, label: t("transport.route.vehicleOption", { name: v.name, seats: v.seats }) }))}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <PersonPicker name="driverPersonId" label={t("transport.route.driver")} hint={t("transport.route.staffHint")} search={search} initial={route?.driver} />
        <PersonPicker name="assistantPersonId" label={t("transport.route.assistant")} hint={t("transport.route.staffHint")} search={search} initial={route?.assistant} />
      </div>
      <StopsEditor initial={route?.stops ?? []} />
      <TextareaField name="note" label={t("transport.route.note")} maxLength={500} defaultValue={route?.note} />
      <SubmitButton className="w-full sm:w-auto">{t("transport.route.save")}</SubmitButton>
    </ActionForm>
  );
}

function StopsEditor({ initial }: { initial: StopDraft[] }) {
  const t = useT();
  const { fields } = useFormState();
  const next = useRef(initial.length + 1);
  const [rows, setRows] = useState(() => (initial.length ? initial : [{ id: "", name: "", pickup: "", dropoff: "" }]).map((s, i) => ({ ...s, key: i })));
  const set = (key: number, patch: Partial<StopDraft>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const swap = (i: number, j: number) =>
    setRows((all) => {
      const out = [...all];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  return (
    <fieldset>
      <legend className="text-base font-semibold text-ink">{t("transport.route.stops")}</legend>
      <p className="mt-0.5 mb-3 text-sm text-ink-muted">{t("transport.route.stopsHint")}</p>
      <input type="hidden" name="stops" value={JSON.stringify(rows.map(({ id, name, pickup, dropoff }) => ({ id, name, pickup, dropoff })))} />
      {fields.stops && <p className="mb-2 text-sm text-danger">{fields.stops}</p>}
      <ol className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.key} className="rounded-lg border border-line bg-surface p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{t("transport.route.stop", { n: i + 1 })}</span>
              <span className="flex gap-1">
                <IconButton label={t("transport.route.up", { n: i + 1 })} disabled={i === 0} onClick={() => swap(i, i - 1)}>
                  <ArrowUp aria-hidden className="h-4 w-4" />
                </IconButton>
                <IconButton label={t("transport.route.down", { n: i + 1 })} disabled={i === rows.length - 1} onClick={() => swap(i, i + 1)}>
                  <ArrowDown aria-hidden className="h-4 w-4" />
                </IconButton>
                <IconButton label={t("transport.route.remove", { n: i + 1 })} disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
                  <Trash2 aria-hidden className="h-4 w-4" />
                </IconButton>
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-[2fr_1fr_1fr]">
              <StopInput className="min-[420px]:col-span-2 sm:col-span-1" label={t("transport.route.stopName")} value={r.name} error={fields[`stops.${i}.name`]} onChange={(name) => set(r.key, { name })} />
              <StopInput type="time" label={t("transport.route.pickup")} value={r.pickup} error={fields[`stops.${i}.pickup`]} onChange={(pickup) => set(r.key, { pickup })} />
              <StopInput type="time" label={t("transport.route.dropoff")} value={r.dropoff} error={fields[`stops.${i}.dropoff`]} onChange={(dropoff) => set(r.key, { dropoff })} />
            </div>
          </li>
        ))}
      </ol>
      <button type="button" className={buttonClass("secondary", "md", "mt-3")} onClick={() => setRows((all) => [...all, { id: "", name: "", pickup: "", dropoff: "", key: next.current++ }])}>
        <Plus aria-hidden className="h-4 w-4" />
        {t("transport.route.addStop")}
      </button>
    </fieldset>
  );
}

function IconButton({ label, ...p }: { label: string; children: ReactNode; disabled: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} className={buttonClass("secondary", "sm", "min-h-10 min-w-10")} {...p} />;
}

function StopInput({ label, value, onChange, error, type = "text", className }: { label: string; value: string; onChange: (v: string) => void; error?: string; type?: "text" | "time"; className?: string }) {
  const id = useId();
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <input id={id} type={type} value={value} maxLength={type === "text" ? 120 : undefined} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined} className={inputClass} />
      {error && (
        <p id={`${id}-e`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
