"use client";
// Tell TamDan something without leaving the page you are on.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bug, CheckCircle2, Heart, Lightbulb, MessageSquareHeart, type LucideIcon } from "lucide-react";
import { sendFeedbackAction } from "@/app/w/[slug]/feedback/actions";
import { FEEDBACK_KINDS, FEEDBACK_MAX, type FeedbackKind } from "@/lib/feedback";
import { ActionForm, SubmitButton, TextareaField, useFormState } from "./form";
import { useT } from "./i18n";
import { Sheet } from "./sheet";
import { buttonClass } from "./ui";

export const FEEDBACK_ICONS: Record<FeedbackKind, LucideIcon> = { problem: Bug, idea: Lightbulb, praise: Heart };
const newKey = () => `fb-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

function KindChoice() {
  const t = useT();
  const error = useFormState().fields.kind;
  return (
    <fieldset aria-describedby={error ? "feedback-kind-error" : undefined}>
      <legend className="mb-2 text-sm font-medium text-ink">{t("feedback.kind")}</legend>
      <div className="grid grid-cols-3 gap-2">
        {FEEDBACK_KINDS.map((k, i) => {
          const Icon = FEEDBACK_ICONS[k];
          return (
            <label
              key={k}
              data-hue={[5, 2, 4][i]}
              className="relative flex min-h-20 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border border-line bg-card px-1 py-3 text-center text-sm text-ink hover:bg-surface-2 has-checked:border-hue-ink has-checked:bg-hue-50 has-checked:font-semibold has-checked:text-hue-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-600"
            >
              <input type="radio" name="kind" value={k} className="absolute inset-0 cursor-pointer opacity-0" />
              <Icon aria-hidden className="h-6 w-6" />
              {t(`feedback.kinds.${k}`)}
            </label>
          );
        })}
      </div>
      {error && (
        <p id="feedback-kind-error" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function FeedbackForm({ slug, page, onSent }: { slug: string; page: string; onSent?: () => void }) {
  const t = useT();
  const [key, setKey] = useState(newKey);
  return (
    <ActionForm
      action={sendFeedbackAction}
      always
      resetOnSuccess
      refresh={!onSent}
      successMessage={onSent ? undefined : t("feedback.thanks")}
      onSuccess={() => {
        setKey(newKey());
        onSent?.();
      }}
      className="space-y-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="page" value={page} />
      <input type="hidden" name="requestKey" value={key} />
      <KindChoice />
      <TextareaField name="message" label={t("feedback.message")} hint={t("feedback.messageHint")} required rows={4} maxLength={FEEDBACK_MAX} />
      <p className="text-sm text-ink-muted">{t("feedback.who")}</p>
      <SubmitButton className="w-full sm:w-auto">{t("feedback.send")}</SubmitButton>
    </ActionForm>
  );
}

/** Opened from the menu of every page. */
export function FeedbackSheet({ open, onClose, slug }: { open: boolean; onClose: () => void; slug: string }) {
  const t = useT();
  const page = usePathname();
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (open) setSent(false);
  }, [open]);
  return (
    <Sheet open={open} onClose={onClose} label={t("feedback.title")} className="sm:w-[32rem]">
      {sent ? (
        <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
          <CheckCircle2 aria-hidden className="h-14 w-14 animate-pop text-ok" />
          <p className="text-lg font-semibold text-heading">{t("feedback.thanks")}</p>
          <p className="max-w-sm text-ink-muted">{t("feedback.thanksBody")}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={onClose} className={buttonClass("primary")}>
              {t("common.close")}
            </button>
            <Link href={`/w/${slug}/feedback`} onClick={onClose} className={buttonClass("secondary")}>
              {t("feedback.mine")}
            </Link>
          </div>
        </div>
      ) : (
        <>
          <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold text-heading">
            <MessageSquareHeart aria-hidden className="h-5 w-5 text-brand-700" />
            {t("feedback.title")}
          </h2>
          <p className="mb-4 text-sm text-ink-muted">{t("feedback.intro")}</p>
          <FeedbackForm slug={slug} page={page} onSent={() => setSent(true)} />
        </>
      )}
    </Sheet>
  );
}
