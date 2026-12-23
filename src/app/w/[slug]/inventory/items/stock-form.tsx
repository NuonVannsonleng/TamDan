"use client";
// Receive, issue, return, transfer or count one item. The request key comes from the server with the
// page and changes only after a saved result, so a double tap or a retry records one movement.
import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { PersonPicker } from "@/components/person-picker";
import { Alert, cx } from "@/components/ui";
import type { StockAction, StockHolder, StockLine } from "@/server/services/inventory";
import { findPeopleAction, moveStockAction } from "../actions";

const ACTIONS: StockAction[] = ["receive", "issue", "return", "transfer", "count"];

export function StockForm({
  slug,
  itemId,
  unit,
  today,
  requestKey,
  locations,
  stock,
  holders,
}: {
  slug: string;
  itemId: string;
  unit: string;
  today: string;
  requestKey: string;
  locations: { value: string; label: string }[];
  stock: StockLine[];
  holders: StockHolder[];
}) {
  const t = useT();
  const [action, setAction] = useState<StockAction>(stock.length ? "issue" : "receive");
  const [from, setFrom] = useState(stock[0]?.location_id ?? locations[0]?.value ?? "");
  const [done, setDone] = useState<string | null>(null);
  const here = stock.find((s) => s.location_id === from)?.on_hand ?? 0;

  return (
    <div className="space-y-4 p-4 sm:p-5">
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-ink">{t("inventory.move.what")}</legend>
        <div className="flex flex-wrap gap-2">
          {ACTIONS.map((a) => (
            <label
              key={a}
              className={cx(
                "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm focus-within:ring-2 focus-within:ring-brand-600",
                a === action ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
              )}
            >
              <input
                type="radio"
                name={`stock-action-${itemId}`}
                className="h-4 w-4 accent-brand-700"
                checked={a === action}
                onChange={() => {
                  setAction(a);
                  setDone(null);
                }}
              />
              {t(`inventory.move.${a}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {/* A new form per action and after each saved movement: nothing typed carries over. */}
      <ActionForm
        key={`${action}:${requestKey}`}
        action={moveStockAction}
        onSuccess={(d) => {
          const r = d as { onHand: number; recorded: boolean };
          setDone(t(r.recorded ? "inventory.move.done" : "inventory.move.countMatches", { n: r.onHand }));
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="itemId" value={itemId} />
        <input type="hidden" name="action" value={action} />
        <input type="hidden" name="requestKey" value={requestKey} />
        <SelectField
          name="locationId"
          label={t(action === "transfer" ? "inventory.move.from" : "inventory.field.location")}
          hint={t("inventory.move.onHandHere", { n: here, unit })}
          required
          options={locations}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        {action === "transfer" && <SelectField name="toLocationId" label={t("inventory.move.to")} required options={locations.filter((l) => l.value !== from)} placeholder="—" />}
        <TextField
          name="quantity"
          type="number"
          inputMode="numeric"
          min={action === "count" ? 0 : 1}
          step={1}
          label={t(action === "count" ? "inventory.move.counted" : "inventory.move.quantity", { unit })}
          hint={action === "count" ? t("inventory.move.countHint") : undefined}
          required
        />
        {action === "issue" && (
          <div className="sm:col-span-2">
            <PersonPicker name="personId" label={t("inventory.move.toPerson")} search={(q) => findPeopleAction(slug, q)} />
          </div>
        )}
        {action === "return" && holders.length > 0 && (
          <SelectField
            name="personId"
            label={t("inventory.move.fromPerson")}
            options={holders.map((h) => ({ value: h.person_id, label: t("inventory.move.holder", { name: h.display_name, number: h.number, n: h.outstanding }) }))}
            placeholder={t("inventory.move.noPerson")}
          />
        )}
        {action !== "count" && <TextField name="movedOn" type="date" label={t("common.date")} required max={today} defaultValue={today} />}
        <TextField name="reason" label={t(action === "count" ? "inventory.move.countReason" : "inventory.field.note")} required={action === "count"} maxLength={300} className="sm:col-span-2" />
        <div className="sm:col-span-2">
          <SubmitButton>{t(`inventory.move.${action}`)}</SubmitButton>
        </div>
      </ActionForm>
      <div aria-live="polite">{done && <Alert tone="success">{done}</Alert>}</div>
    </div>
  );
}
