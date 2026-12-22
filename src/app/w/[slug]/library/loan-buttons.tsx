"use client";
import { ActionForm, SubmitButton } from "@/components/form";
import { useT } from "@/components/i18n";
import type { LoanRow } from "@/server/services/library";
import { loseAction, renewAction } from "./actions";

/** Renew (staff and the borrower) and "lost" (staff). Says why when a loan can't be renewed. */
export function LoanButtons({ slug, loan, staff = false, onDone }: { slug: string; loan: LoanRow; staff?: boolean; onDone?: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-start gap-2">
      {loan.renew_block ? (
        <p className="min-w-0 flex-1 basis-48 text-sm text-ink-muted">{t(loan.renew_block)}</p>
      ) : (
        <ActionForm action={renewAction} onSuccess={onDone} className="inline-block">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="loanId" value={loan.id} />
          <input type="hidden" name="renewals" value={loan.renewals} />
          <SubmitButton variant="secondary">{t("library.loan.renew")}</SubmitButton>
        </ActionForm>
      )}
      {staff && (
        <ActionForm action={loseAction} onSuccess={onDone} confirm={t("library.loan.lostConfirm")} className="inline-block">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="loanId" value={loan.id} />
          <SubmitButton variant="ghost">{t("library.loan.lost")}</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}
