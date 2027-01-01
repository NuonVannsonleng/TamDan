"use client";
import { useState } from "react";
import { QrCode } from "lucide-react";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { useT } from "@/components/i18n";
import { cx } from "@/components/ui";
import { startPaymentAction } from "./actions";

interface Choice {
  value: string;
  label: string;
}
/** `full` and `due` are left out when they can't be paid here in one go. */
export function AmountForm({ slug, personId, requestKey, invoice: i }: { slug: string; personId: string; requestKey: string; invoice: { id: string; currency: string; full: Choice | null; due: (Choice & { on: string }) | null } }) {
  const t = useT();
  const [key] = useState(requestKey);
  const [choice, setChoice] = useState(i.due ? "due" : i.full ? "full" : "other");
  const options = [...(i.due ? [{ id: "due", text: t("khqr.pay.due", { date: i.due.on }), amount: i.due.label }] : []), ...(i.full ? [{ id: "full", text: t("khqr.pay.full"), amount: i.full.label }] : []), { id: "other", text: t("khqr.pay.other"), amount: "" }];
  return (
    <ActionForm action={startPaymentAction} redirectTo={(d) => `/w/${slug}/fees/pay/${(d as { id: string }).id}`} className="space-y-4 p-4 sm:p-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="invoiceId" value={i.id} />
      <input type="hidden" name="requestKey" value={key} />
      {i.full && <input type="hidden" name="amount.full" value={i.full.value} />}
      {i.due && <input type="hidden" name="amount.due" value={i.due.value} />}
      <p aria-live="polite" className="py-3 text-center text-4xl font-bold tracking-tight tabular-nums text-heading">
        <span key={choice} className="inline-block animate-reveal">
          {options.find((o) => o.id === choice)?.amount || i.currency}
        </span>
      </p>
      <fieldset>
        <legend className="mb-2 font-medium">{t("khqr.pay.howMuch")}</legend>
        <div className="space-y-2">
          {options.map((o) => (
            <label key={o.id} className={cx("flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-2", choice === o.id ? "border-brand-700 bg-brand-50" : "border-line hover:border-brand-600")}>
              <input type="radio" name="choice" value={o.id} checked={choice === o.id} onChange={() => setChoice(o.id)} className="h-5 w-5 shrink-0 accent-brand-700" />
              <span className="min-w-0 flex-1">{o.text}</span>
              <strong className="tabular-nums">{o.amount}</strong>
            </label>
          ))}
        </div>
      </fieldset>
      {choice === "other" && (
        <div className="animate-reveal">
          <TextField name="amount" label={t("khqr.pay.amountIn", { currency: i.currency })} required inputMode="decimal" autoFocus />
        </div>
      )}
      <SubmitButton size="lg" className="w-full">
        <QrCode aria-hidden className="h-5 w-5" />
        {t("khqr.pay.makeCode")}
      </SubmitButton>
    </ActionForm>
  );
}
