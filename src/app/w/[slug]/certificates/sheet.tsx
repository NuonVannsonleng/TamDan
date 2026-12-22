// The certificate as printed. No hooks and no data access, so the live preview, the issue preview
// and the printable page all show the same sheet. Labels are in the certificate's own language.
import { cx } from "@/components/ui";
import type { Locale, TFn } from "@/lib/i18n";

export interface SheetLabels {
  awardedTo: string;
  number: string;
  issuedOn: string;
  checkAt: string;
  revoked: string;
  revokedNote: string;
}
/** Pass a translator for the certificate's language, not the reader's. */
export const sheetLabels = (t: TFn): SheetLabels => ({
  awardedTo: t("certificates.sheet.awardedTo"),
  number: t("certificates.sheet.number"),
  issuedOn: t("certificates.sheet.issuedOn"),
  checkAt: t("certificates.sheet.checkAt"),
  revoked: t("certificates.sheet.revoked"),
  revokedNote: t("certificates.sheet.revokedNote"),
});

export function CertificateSheet({
  institution,
  heading,
  name,
  body,
  signatoryName,
  signatoryTitle,
  language,
  number,
  date,
  checkUrl,
  revoked,
  labels,
  headingTag: H = "p",
}: {
  institution: string;
  heading: string;
  name: string;
  body: string;
  signatoryName: string | null;
  signatoryTitle: string | null;
  language: Locale;
  number: string;
  date: string;
  /** null in previews: the address exists once the certificate is issued. */
  checkUrl: string | null;
  revoked?: boolean;
  labels: SheetLabels;
  headingTag?: "h1" | "p";
}) {
  return (
    <article
      lang={language}
      className="mx-auto flex w-full max-w-5xl flex-col justify-between gap-6 rounded-sm border-4 border-double border-navy-900 bg-white p-4 text-center text-ink sm:aspect-[277/190] sm:p-10 print:aspect-auto print:min-h-[186mm] print:max-w-none print:border-black print:p-[8mm] print:text-black"
    >
      <div className="min-w-0">
        {revoked && (
          <div className="mb-4 border-4 border-danger p-2 text-danger print:border-black print:text-black">
            <p className="text-2xl font-bold uppercase tracking-wide sm:text-3xl">{labels.revoked}</p>
            <p className="text-sm">{labels.revokedNote}</p>
          </div>
        )}
        <p className="break-words text-lg font-semibold text-navy-900 sm:text-xl print:text-black">{institution}</p>
        <H className={cx("mt-3 text-balance break-words font-semibold", heading.length > 50 ? "text-xl sm:text-2xl" : "text-2xl sm:text-4xl")}>{heading}</H>
      </div>
      <div className="min-w-0">
        {/* The name stands on its own line unless the text already says it. */}
        {!body.includes(name) && (
          <>
            <p className="text-sm text-ink-muted print:text-black">{labels.awardedTo}</p>
            <p className={cx("mb-3 mt-1 text-balance break-words font-semibold [overflow-wrap:anywhere]", name.length > 40 ? "text-xl sm:text-2xl" : "text-2xl sm:text-4xl")}>{name}</p>
          </>
        )}
        <p
          className={cx(
            "mx-auto max-w-3xl print:max-w-none whitespace-pre-line text-pretty break-words [overflow-wrap:anywhere]",
            body.length > 800 ? "text-sm" : body.length > 400 ? "text-base" : "text-base sm:text-xl",
          )}
        >
          {body}
        </p>
      </div>
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-6 text-left">
          <dl className="text-sm">
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-ink-muted print:text-black">{labels.number}</dt>
              <dd className="font-medium tabular-nums">{number}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-ink-muted print:text-black">{labels.issuedOn}</dt>
              <dd className="font-medium">{date}</dd>
            </div>
          </dl>
          {(signatoryName || signatoryTitle) && (
            <div className="min-w-48 max-w-full border-t border-ink pt-1 text-center text-sm sm:max-w-xs print:border-black">
              {signatoryName && <p className="break-words font-medium">{signatoryName}</p>}
              {signatoryTitle && <p className="break-words text-ink-muted print:text-black">{signatoryTitle}</p>}
            </div>
          )}
        </div>
        {checkUrl && (
          <p className="border-t border-line pt-2 text-xs text-ink-muted print:border-black print:text-black">
            {labels.checkAt} <span className="inline-block max-w-full break-all font-medium text-ink print:text-black">{checkUrl}</span>
          </p>
        )}
      </div>
    </article>
  );
}
