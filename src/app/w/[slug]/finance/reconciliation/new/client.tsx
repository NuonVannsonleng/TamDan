"use client";
// Tick the items on the statement, enter the counted amount and close. The server computes the
// expected amount again; the totals here are only what the person sees before confirming.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useT } from "@/components/i18n";
import { ActionForm, SubmitButton, TextField, TextareaField } from "@/components/form";
import { Alert, Badge, Card, CardHeader, buttonClass, cx } from "@/components/ui";
import { formatMoney, parseMoney, sumMinor } from "@/lib/money";
import { closeReconciliationAction } from "../actions";
import { newRequestKey } from "../../payments/split";

interface Item {
  kind: "payment" | "reversal";
  id: string;
  number: string;
  receiptNumber: string;
  amountMinor: number;
  dateText: string;
  earlier: boolean;
  reference: string | null;
  learner: string;
}

const keyOf = (i: Pick<Item, "kind" | "id">) => `${i.kind}:${i.id}`;
const ref = (i: Item) => ({ kind: i.kind, id: i.id });

/** Statement totals may be negative when more was reversed than received. */
function parseSigned(input: string, currency: string): number | null {
  const s = input.trim().replace(/^\u2212/, "-");
  const v = parseMoney(s.startsWith("-") ? s.slice(1) : s, currency);
  return v !== null && v !== 0 && s.startsWith("-") ? -v : v;
}

export function ReconcileForm({ slug, scope, items }: { slug: string; scope: { method: string; currency: string; campusId: string; from: string; to: string }; items: Item[] }) {
  const t = useT();
  const router = useRouter();
  const [requestKey] = useState<string>(newRequestKey);
  // Everything starts ticked; remembering what was left out keeps new items ticked after a refresh.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [counted, setCounted] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");

  const ticked = items.filter((i) => !left.has(keyOf(i)));
  const leftOut = items.filter((i) => left.has(keyOf(i)));
  const expected = sumMinor(ticked.map((i) => i.amountMinor));
  const countedMinor = parseSigned(counted, scope.currency);
  const difference = countedMinor === null ? null : sumMinor([countedMinor, -expected]);
  const show = (n: number) => formatMoney(n, scope.currency);
  // Ask for confirmation only when the form can succeed; otherwise let the server name the fields.
  const ready = difference !== null && ticked.length > 0 && (difference === 0 || note.trim() !== "");

  const toggle = (i: Item) =>
    setLeft((cur) => {
      const next = new Set(cur);
      if (!next.delete(keyOf(i))) next.add(keyOf(i));
      return next;
    });

  return (
    <ActionForm
      action={() =>
        closeReconciliationAction(slug, { ...scope, items: ticked.map(ref), leftOut: leftOut.map(ref), expectedMinor: expected, counted, statementReference: reference, note, requestKey })
      }
      refresh={false}
      redirectTo={(d) => `/w/${slug}/finance/reconciliation/${(d as { id: string }).id}`}
      confirm={ready ? t("payments.recon.confirm", { n: ticked.length, expected: show(expected), counted: show(countedMinor!), difference: show(difference) }) : undefined}
    >
      <Card className="mb-5">
        <CardHeader
          title={t("payments.recon.itemsCount", { n: items.length })}
          description={t("payments.recon.itemsHint")}
          actions={
            <>
              <button type="button" onClick={() => setLeft(new Set())} className={buttonClass("secondary")}>
                {t("payments.recon.tickAll")}
              </button>
              <button type="button" onClick={() => setLeft(new Set(items.map(keyOf)))} className={buttonClass("secondary")}>
                {t("payments.recon.tickNone")}
              </button>
              <button type="button" onClick={() => router.refresh()} className={buttonClass("ghost")}>
                <RefreshCw aria-hidden className="h-4 w-4" />
                {t("payments.recon.refresh")}
              </button>
            </>
          }
        />
        <ul className="divide-y divide-line">
          {items.map((i) => {
            const on = !left.has(keyOf(i));
            return (
              <li key={keyOf(i)}>
                <label className={cx("flex min-h-11 cursor-pointer items-start gap-3 px-4 py-3 text-sm hover:bg-surface-2 sm:px-5", !on && "text-ink-muted")}>
                  <input type="checkbox" checked={on} onChange={() => toggle(i)} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {i.number}
                      {i.kind === "reversal" && <Badge tone="danger">{t("payments.recon.reversal")}</Badge>}
                      {i.earlier && <Badge tone="warn">{t("payments.recon.earlier")}</Badge>}
                    </span>
                    <span className="block break-words">{i.kind === "reversal" ? t("payments.list.reversalOf", { number: i.receiptNumber }) : i.learner}</span>
                    <span className="block break-words text-xs text-ink-muted">{[i.dateText, i.reference].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className={cx("whitespace-nowrap tabular-nums", i.amountMinor < 0 && "text-danger")}>{show(i.amountMinor)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <CardHeader title={t("payments.recon.compare")} />
        <div className="space-y-4 p-4 sm:p-5">
          <dl className="grid gap-3 sm:grid-cols-3" aria-live="polite">
            <Figure label={t("payments.recon.expected")} value={show(expected)} />
            <Figure label={t("payments.recon.counted")} value={countedMinor === null ? "—" : show(countedMinor)} />
            <Figure label={t("payments.recon.difference")} value={difference === null ? "—" : show(difference)} warn={!!difference} />
          </dl>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="counted"
              label={t("payments.recon.countedField", { currency: scope.currency })}
              hint={t("payments.recon.countedHint")}
              required
              autoComplete="off"
              value={counted}
              onChange={(e) => setCounted(e.target.value)}
            />
            <TextField name="statementReference" label={t("payments.recon.statementReference")} hint={t("payments.recon.statementReferenceHint")} maxLength={120} autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <TextareaField name="note" label={t("payments.field.note")} hint={t("payments.recon.noteHint")} required={!!difference} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          <Alert tone="info">{t("payments.recon.finalNote")}</Alert>
          <SubmitButton>{t("payments.recon.close")}</SubmitButton>
        </div>
      </Card>
    </ActionForm>
  );
}

function Figure({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className={cx("text-xl font-semibold tabular-nums", warn && "text-warn")}>{value}</dd>
    </div>
  );
}
