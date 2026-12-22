import { Ban, CheckCircle2, CircleHelp, Hourglass } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Card, DefList, EmptyState, cx } from "@/components/ui";
import { getLocale, getT } from "@/server/i18n";
import { requestMeta } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { checkCertificate, type PublicCertificate } from "@/server/services/certificates";
import { fmtDate } from "@/app/w/[slug]/attendance/format";
import { CheckForm } from "../check-form";

export const dynamic = "force-dynamic";

/** The title never contains certificate data, and neither page is indexed or sends a referrer. */
export async function generateMetadata() {
  return { title: (await getT())("certificates.check.title"), robots: { index: false, follow: false }, referrer: "no-referrer" as const };
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
};

/**
 * Public answer for one code. Unknown and malformed codes, suspended institutions and a switched-off
 * module all give the same "can't be confirmed" answer.
 */
export default async function CertificateResultPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const t = await getT();
  const locale = await getLocale();
  let c: PublicCertificate | null = null;
  let busy = false;
  try {
    c = await checkCertificate(decode(code), (await requestMeta()).ip);
  } catch (e) {
    if (!(e instanceof AppError && e.code === "rate_limited")) throw e;
    busy = true;
  }
  const State = c?.valid ? CheckCircle2 : Ban;
  return (
    <PublicShell>
      <h1 className="mb-5 text-2xl font-semibold text-navy-900">{t("certificates.check.title")}</h1>
      {c ? (
        <Card>
          <div className={cx("flex items-start gap-3 rounded-t-xl border-b px-4 py-4 sm:px-5", c.valid ? "border-ok/20 bg-ok-50 text-ok" : "border-danger/20 bg-danger-50 text-danger")}>
            <State aria-hidden className="mt-0.5 h-6 w-6 shrink-0" />
            <div>
              <p className="text-lg font-semibold">{t(c.valid ? "certificates.state.valid" : "certificates.state.revoked")}</p>
              <p className="text-sm">{t(c.valid ? "certificates.check.validBody" : "certificates.check.revokedBody")}</p>
            </div>
          </div>
          <div className="p-4 sm:p-5">
            <DefList
              items={[
                [t("certificates.check.institution"), c.institution],
                [t("certificates.check.heading"), c.heading],
                [t("certificates.check.recipient"), c.recipient],
                [t("certificates.sheet.number"), c.number],
                [t("certificates.sheet.issuedOn"), fmtDate(locale, c.issued_on, "long")],
              ]}
            />
          </div>
        </Card>
      ) : (
        <Card>
          <EmptyState icon={busy ? Hourglass : CircleHelp} title={t(busy ? "certificates.check.busy" : "certificates.check.unknown")} body={t(busy ? "error.rateLimited" : "certificates.check.unknownBody")} />
        </Card>
      )}
      <p className="mt-4 text-xs text-ink-muted">{t("certificates.check.notOfficial")}</p>
      <section aria-labelledby="another" className="mt-8">
        <h2 id="another" className="mb-3 text-base font-semibold text-ink">
          {t("certificates.check.another")}
        </h2>
        <Card className="p-4 sm:p-5">
          <CheckForm t={t} />
        </Card>
      </section>
    </PublicShell>
  );
}
