"use client";
import { useState } from "react";
import { useT } from "@/components/i18n";
import { ActionForm, SubmitButton } from "@/components/form";
import type { CancelResult, RetryResult } from "@/server/services/messaging";
import { cancelBatchAction, retryAction } from "./actions";

/** `target` names one delivery, one batch or, when empty, all notices about help requests. */
export function RetryButton({ slug, target, which, label, confirm, size = "sm" }: { slug: string; target: { deliveryId?: string; batchId?: string }; which: "failed" | "uncertain"; label: string; confirm?: string; size?: "sm" | "md" }) {
  const t = useT();
  const [result, setResult] = useState<RetryResult | null>(null);
  return (
    <div className="space-y-1">
      <ActionForm action={retryAction} confirm={confirm} onSuccess={(d) => setResult(d as RetryResult)}>
        <input type="hidden" name="slug" value={slug} />
        {Object.entries(target).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <input type="hidden" name="which" value={which} />
        {/* The confirmation above says that the message may arrive twice. */}
        {confirm && <input type="hidden" name="acceptDuplicate" value="true" />}
        <SubmitButton variant="secondary" size={size} className="min-h-10">
          {label}
        </SubmitButton>
      </ActionForm>
      <div aria-live="polite" className="text-sm text-ink-muted">
        {result && result.queued > 0 && <p>{t("messaging.batch.retried", { n: result.queued })}</p>}
        {result && result.kept > 0 && <p>{t("messaging.batch.kept", { n: result.kept })}</p>}
        {result && !result.queued && !result.kept && <p>{t("messaging.batch.nothing")}</p>}
      </div>
    </div>
  );
}

/** Stays on the page after cancelling, to say what could not be recalled. */
export function CancelButton({ slug, batchId, waiting, sent, cancelled }: { slug: string; batchId: string; waiting: number; sent: number; cancelled: boolean }) {
  const t = useT();
  const [result, setResult] = useState<CancelResult | null>(null);
  return (
    <div aria-live="polite">
      {result && (
        <p className="text-sm text-ink">
          {t("messaging.batch.cancelDone", { cancelled: result.cancelled, sent: result.sent })}
          {result.uncertain > 0 && ` ${t("messaging.batch.cancelUncertain", { n: result.uncertain })}`}
        </p>
      )}
      {!result && !cancelled && waiting > 0 && (
        <ActionForm action={cancelBatchAction} confirm={t("messaging.batch.cancelConfirm", { waiting, sent })} onSuccess={(d) => setResult(d as CancelResult)}>
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="batchId" value={batchId} />
          <SubmitButton variant="secondary">{t("messaging.batch.cancel", { n: waiting })}</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}
