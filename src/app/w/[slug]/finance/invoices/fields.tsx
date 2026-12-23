"use client";
// Rows of charges and due dates, shared by the fee plan form and the single invoice form.
// Inputs are named items.0.label, installments.1.percent … so server errors land on the right field.
import { useState } from "react";
import { Plus, Scale, Trash2 } from "lucide-react";
import { TextField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { buttonClass, cx } from "@/components/ui";
import { formatMoney, formatPercentBp, parseMoney, parsePercentBp } from "@/lib/money";

/** One key per opened form: a repeated submit returns the first result instead of writing twice. */
export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export interface ItemRow {
  label: string;
  amount: string;
  scholarshipApplies: boolean;
}
export interface ShareRow {
  dueDate: string;
  percent: string;
}
let seq = 0;
const withId = <T,>(r: T) => ({ ...r, id: ++seq });

function RowError({ name }: { name: string }) {
  const { fields } = useFormState();
  return fields[name] ? (
    <p role="alert" className="text-sm text-danger">
      {fields[name]}
    </p>
  ) : null;
}

const validCurrency = (c: string) => /^[A-Za-z]{3}$/.test(c.trim());

export function ItemRows({ initial, currency, max = 30 }: { initial: ItemRow[]; currency: string; max?: number }) {
  const t = useT();
  const [rows, setRows] = useState(() => (initial.length ? initial : [{ label: "", amount: "", scholarshipApplies: true }]).map(withId));
  const set = (id: number, patch: Partial<ItemRow>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const cur = validCurrency(currency) ? currency.trim().toUpperCase() : null;
  const amounts = cur ? rows.map((r) => parseMoney(r.amount, cur)) : [];
  const total = cur && amounts.every((a) => a !== null) ? amounts.reduce<number>((a, v) => a + (v ?? 0), 0) : null;
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-ink">{t("fees.items.title")}</legend>
      <RowError name="items" />
      <ul className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.id} className="rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
              <TextField name={`items.${i}.label`} label={t("fees.items.label", { n: i + 1 })} required maxLength={160} value={r.label} onChange={(e) => set(r.id, { label: e.target.value })} />
              <TextField
                name={`items.${i}.amount`}
                label={cur ? t("fees.items.amountIn", { currency: cur }) : t("fees.items.amount")}
                required
                inputMode="decimal"
                autoComplete="off"
                maxLength={24}
                value={r.amount}
                onChange={(e) => set(r.id, { amount: e.target.value })}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <label className="flex min-h-10 items-center gap-2 text-sm text-ink">
                <input type="checkbox" name={`items.${i}.scholarship`} checked={r.scholarshipApplies} onChange={(e) => set(r.id, { scholarshipApplies: e.target.checked })} className="h-5 w-5 accent-brand-700" />
                {t("fees.items.scholarshipApplies")}
              </label>
              {rows.length > 1 && (
                <button type="button" className={buttonClass("ghost", "sm", "min-h-10")} aria-label={t("fees.items.removeN", { n: i + 1 })} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}>
                  <Trash2 aria-hidden className="h-4 w-4" />
                  {t("common.remove")}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={buttonClass("secondary")} disabled={rows.length >= max} onClick={() => setRows((all) => [...all, withId({ label: "", amount: "", scholarshipApplies: true })])}>
          <Plus aria-hidden className="h-4 w-4" />
          {t("fees.items.add")}
        </button>
        <p className="text-sm text-ink" aria-live="polite">
          {t("fees.items.total")}: <strong className="tabular-nums">{total !== null && cur ? formatMoney(total, cur) : "—"}</strong>
        </p>
      </div>
    </fieldset>
  );
}

export function ScheduleRows({ initial, max = 12 }: { initial: ShareRow[]; max?: number }) {
  const t = useT();
  const [rows, setRows] = useState(() => (initial.length ? initial : [{ dueDate: "", percent: "100" }]).map(withId));
  const set = (id: number, patch: Partial<ShareRow>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const parts = rows.map((r) => parsePercentBp(r.percent));
  const total = parts.reduce<number>((a, v) => a + (v ?? 0), 0);
  const exact = total === 10_000 && parts.every((p) => !!p);
  const splitEvenly = () =>
    setRows((all) => {
      const base = Math.floor(10_000 / all.length);
      const extra = 10_000 - base * all.length;
      return all.map((r, i) => ({ ...r, percent: formatPercentBp(base + (i < extra ? 1 : 0)).replace("%", "") }));
    });
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-ink">{t("fees.schedule.title")}</legend>
      <p className="text-sm text-ink-muted">{t("fees.schedule.hint")}</p>
      <RowError name="installments" />
      <ul className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.id} className="flex flex-wrap items-end gap-3 rounded-lg border border-line p-3">
            <TextField name={`installments.${i}.dueDate`} type="date" label={t("fees.schedule.dueDateN", { n: i + 1 })} required className="min-w-36 flex-1" value={r.dueDate} onChange={(e) => set(r.id, { dueDate: e.target.value })} />
            <TextField
              name={`installments.${i}.percent`}
              label={t("fees.schedule.percent")}
              required
              inputMode="decimal"
              autoComplete="off"
              maxLength={7}
              className="w-28"
              value={r.percent}
              onChange={(e) => set(r.id, { percent: e.target.value })}
            />
            {rows.length > 1 && (
              <button type="button" className={buttonClass("ghost")} aria-label={t("fees.schedule.removeN", { n: i + 1 })} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}>
                <Trash2 aria-hidden className="h-4 w-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass("secondary")} disabled={rows.length >= max} onClick={() => setRows((all) => [...all, withId({ dueDate: "", percent: "" })])}>
            <Plus aria-hidden className="h-4 w-4" />
            {t("fees.schedule.add")}
          </button>
          {rows.length > 1 && (
            <button type="button" className={buttonClass("ghost")} onClick={splitEvenly}>
              <Scale aria-hidden className="h-4 w-4" />
              {t("fees.schedule.even")}
            </button>
          )}
        </div>
        <p className={cx("text-sm", exact ? "text-ink" : "text-danger")} aria-live="polite">
          {t(exact ? "fees.schedule.totalOk" : "fees.schedule.totalWrong", { total: formatPercentBp(total) })}
        </p>
      </div>
    </fieldset>
  );
}
