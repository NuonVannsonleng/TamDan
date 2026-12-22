"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { LinkButton } from "@/components/ui";
import { useT } from "@/components/i18n";
import { choosePlanAction } from "../actions";

export function ConfirmChange(p: { slug: string; base: string; planId: string; interval: string; requestKey: string; expected: { kind: string; amountMinor: number; startsOn: string } }) {
  const t = useT();
  const [requestKey] = useState(p.requestKey); // one key per opened form: pressing twice makes one invoice
  const hidden = {
    slug: p.slug,
    planId: p.planId,
    interval: p.interval,
    requestKey,
    expectedKind: p.expected.kind,
    expectedAmount: String(p.expected.amountMinor),
    expectedStart: p.expected.startsOn,
  };
  const charged = p.expected.kind === "invoice" || p.expected.kind === "upgrade";
  return (
    <ActionForm
      action={choosePlanAction}
      redirectTo={(d) => {
        const id = (d as { invoiceId: string | null }).invoiceId;
        return id ? `${p.base}/invoices/${id}` : p.base;
      }}
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="flex flex-wrap gap-2">
        <SubmitButton>{t(charged ? "subscription.change.getInvoice" : "subscription.change.confirm")}</SubmitButton>
        <LinkButton href={p.base} variant="secondary">
          {t("common.cancel")}
        </LinkButton>
      </div>
    </ActionForm>
  );
}
