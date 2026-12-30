"use client";
import { useEffect, useId, useRef, useState } from "react";
import { FileImage, Loader2 } from "lucide-react";
import { ActionForm, SubmitButton, TextField, useFormState } from "@/components/form";
import { useT } from "@/components/i18n";
import { buttonClass, LinkButton } from "@/components/ui";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { requestVerificationAction } from "./actions";

const LONGEST = 2000; // pixels: small print stays readable
const MAX_BYTES = 1_900_000;

export function VerificationForm({ slug, back }: { slug: string; back: string }) {
  const t = useT();
  const [photo, setPhoto] = useState<Blob | null>(null);
  return (
    <ActionForm
      always
      action={(fd) => {
        if (photo) fd.set("document", photo, "document.jpg");
        return requestVerificationAction(fd);
      }}
      redirectTo={back}
      successMessage={t("verification.sent")}
      className="space-y-4 p-4 sm:p-5"
    >
      <input type="hidden" name="slug" value={slug} />
      <TextField name="registrationNumber" label={t("verification.number")} hint={t("verification.numberHint")} required maxLength={80} />
      <TextField name="issuer" label={t("verification.issuer")} hint={t("verification.issuerHint")} required maxLength={120} />
      <TextField name="contact" label={t("verification.contact")} hint={t("verification.contactHint")} required maxLength={160} />
      <DocumentPhoto photo={photo} onChange={setPhoto} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton>{t("verification.send")}</SubmitButton>
        <LinkButton href={back} variant="secondary">
          {t("common.cancel")}
        </LinkButton>
      </div>
    </ActionForm>
  );
}

function DocumentPhoto({ photo, onChange }: { photo: Blob | null; onChange: (b: Blob | null) => void }) {
  const t = useT();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const { fields } = useFormState();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!photo) return setUrl(null);
    const u = URL.createObjectURL(photo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  const message = problem ?? (photo ? null : fields.document);

  const pick = async (f: File) => {
    setBusy(true);
    setProblem(null);
    try {
      onChange(await shrinkPhoto(f, LONGEST, MAX_BYTES));
    } catch {
      setProblem(t("feed.error.cantOpen", { name: f.name }));
    }
    setBusy(false);
  };
  return (
    <div>
      <p id={`${id}-label`} className="mb-1 text-sm font-medium text-ink">
        {t("verification.document")} <span className="text-danger">*</span>
      </p>
      {url && <img src={url} alt={t("verification.document")} className="mb-3 max-h-72 w-auto max-w-full animate-reveal rounded-xl border border-line" />}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void pick(f);
        }}
      />
      <button type="button" onClick={() => input.current?.click()} disabled={busy} aria-describedby={`${id}-label ${id}-hint`} className={buttonClass("secondary")}>
        {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <FileImage aria-hidden className="h-4 w-4" />}
        {t(photo ? "verification.changePhoto" : "verification.choosePhoto")}
      </button>
      {message && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {message}
        </p>
      )}
      <p id={`${id}-hint`} className="mt-2 text-xs text-ink-muted">
        {t("verification.documentHint")}
      </p>
    </div>
  );
}
