"use client";
// Leave request form. The server counts the days and what remains while the person fills it in;
// the same rules run again when the request is sent.
import { useEffect, useState } from "react";
import { useT } from "@/components/i18n";
import { ActionForm, SelectField, SubmitButton, TextareaField, TextField } from "@/components/form";
import { Alert } from "@/components/ui";
import type { LeaveQuote } from "@/server/services/leave";
import { newRequestKey } from "../registration/reasons";
import { previewLeaveAction, requestLeaveAction } from "./actions";

interface TypeOption {
  id: string;
  name: string;
  is_paid: boolean;
  reason_required: boolean;
}

type Quote = { state: "idle" } | { state: "loading" } | { state: "failed" } | { state: "refused"; message: string } | { state: "ready"; quote: LeaveQuote };

export function LeaveRequestForm({ slug, today, types, employees }: { slug: string; today: string; types: TypeOption[]; employees?: { value: string; label: string }[] }) {
  const t = useT();
  const hr = !!employees;
  // One key per opened form: a double tap or a retry after a lost response sends one request.
  const [requestKey] = useState(newRequestKey);
  const [personId, setPersonId] = useState("");
  const [typeId, setTypeId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [part, setPart] = useState("full");
  const [quote, setQuote] = useState<Quote>({ state: "idle" });
  const single = !!start && start === end;
  const dayPart = single ? part : "full";
  const complete = !!typeId && !!start && !!end && (!hr || !!personId);
  const reasonRequired = !!types.find((x) => x.id === typeId)?.reason_required;

  useEffect(() => {
    if (!complete) {
      setQuote({ state: "idle" });
      return;
    }
    let current = true;
    setQuote({ state: "loading" });
    const timer = setTimeout(async () => {
      try {
        const r = await previewLeaveAction(slug, { personId, leaveTypeId: typeId, startDate: start, endDate: end, dayPart });
        if (current) setQuote(r.ok ? { state: "ready", quote: r.data } : { state: "refused", message: r.error.message });
      } catch {
        if (current) setQuote({ state: "failed" });
      }
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [slug, complete, personId, typeId, start, end, dayPart]);

  const days = (n: number) => t(n === 1 ? "leave.days.one" : "leave.days.many", { n });

  return (
    <ActionForm
      action={(fd) => {
        fd.set("requestKey", requestKey);
        return requestLeaveAction(fd);
      }}
      redirectTo={(d) => `/w/${slug}/leave/requests/${(d as { id: string }).id}`}
      className="space-y-4"
    >
      <input type="hidden" name="slug" value={slug} />
      {!single && <input type="hidden" name="dayPart" value="full" />}
      {employees && <SelectField name="personId" label={t("leave.form.employee")} required placeholder={t("leave.form.chooseEmployee")} options={employees} value={personId} onChange={(e) => setPersonId(e.target.value)} />}
      <SelectField
        name="leaveTypeId"
        label={t("leave.form.type")}
        required
        placeholder={t("leave.form.chooseType")}
        options={types.map((x) => ({ value: x.id, label: `${x.name} · ${t(x.is_paid ? "leave.paid" : "leave.unpaid")}` }))}
        value={typeId}
        onChange={(e) => setTypeId(e.target.value)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          type="date"
          name="startDate"
          label={t("leave.form.start")}
          required
          min={hr ? undefined : today}
          value={start}
          onChange={(e) => {
            const v = e.target.value;
            setStart(v);
            // Most requests start as a single day.
            if (v && (!end || end < v)) setEnd(v);
          }}
        />
        <TextField type="date" name="endDate" label={t("leave.form.end")} required min={start || (hr ? undefined : today)} value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      {single && (
        <SelectField name="dayPart" label={t("leave.form.part")} required options={["full", "am", "pm"].map((v) => ({ value: v, label: t(`leave.part.${v}`) }))} value={part} onChange={(e) => setPart(e.target.value)} />
      )}
      <TextareaField name="reason" label={t("leave.form.reason")} required={reasonRequired} hint={t(hr ? "leave.form.reasonHintHr" : "leave.form.reasonHint")} maxLength={1000} />

      <div aria-live="polite">
        {quote.state === "idle" && <p className="text-sm text-ink-muted">{t("leave.form.fillIn")}</p>}
        {quote.state === "loading" && <p className="text-sm text-ink-muted">{t("leave.form.checking")}</p>}
        {quote.state === "failed" && <Alert tone="warning">{t("leave.form.quoteFailed")}</Alert>}
        {quote.state === "refused" && <Alert tone="warning">{quote.message}</Alert>}
        {quote.state === "ready" && (
          <Alert tone={quote.quote.problem ? "warning" : "info"} title={quote.quote.problem ? t(quote.quote.problem.key) : undefined}>
            {quote.quote.days > 0 && (
              <>
                <p>{t("leave.form.quoteDays", { days: days(quote.quote.days) })}</p>
                <p>
                  {quote.quote.remaining === null
                    ? t("leave.form.quoteNoLimit")
                    : quote.quote.remainingAfter !== null && quote.quote.remainingAfter >= 0
                      ? t("leave.form.quoteRemaining", { before: days(quote.quote.remaining), after: days(quote.quote.remainingAfter) })
                      : t("leave.balance.remainingValue", { n: days(quote.quote.remaining) })}
                </p>
              </>
            )}
          </Alert>
        )}
      </div>
      <SubmitButton className="w-full sm:w-auto">{t(hr ? "leave.form.submitHr" : "leave.form.submit")}</SubmitButton>
    </ActionForm>
  );
}
