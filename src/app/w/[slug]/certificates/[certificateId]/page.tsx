// One certificate, printed on A4 landscape from the stored wording. Its holder and managers in scope
// may open it; the reason for revoking it is shown to managers only and never printed.
import type { ReactNode } from "react";
import Link from "next/link";
import { ExternalLink, RotateCcw } from "lucide-react";
import { Alert, Card, CardHeader, DefList, LinkButton } from "@/components/ui";
import { ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { moduleEnabled } from "@/server/access/context";
import { appUrl } from "@/server/auth/mail";
import { createT } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import { fmtDate } from "../../attendance/format";
import { revokeAction } from "../actions";
import { PrintCertificate } from "../client";
import { loadCertificate } from "../load";
import { CertificatesOff, ValidityBadge } from "../parts";
import { CertificateSheet, sheetLabels } from "../sheet";
import { groupCode, printedDate } from "../wording";

export async function generateMetadata() {
  return { title: (await getT())("certificates.one") };
}

export default async function CertificatePage({ params }: { params: Promise<{ slug: string; certificateId: string }> }) {
  const { slug, certificateId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  const c = await loadCertificate(ctx, certificateId);
  const m = c.manage;
  const base = `/w/${slug}/certificates`;
  const path = `/certificate/${groupCode(c.verify_code)}`;
  const link = (r: { id: string; number: string }) => (
    <Link href={`${base}/${r.id}`} className="inline-flex min-h-11 items-center font-medium text-brand-700 underline">
      {r.number}
    </Link>
  );
  return (
    <>
      <style>{"@page{size:A4 landscape;margin:10mm}"}</style>
      <div className="no-print">
        <Link href={m ? base : `${base}/mine`} className="mb-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
          ← {t(m ? "certificates.title" : "certificates.mine.title")}
        </Link>
        {c.revoked && (
          <Alert tone="error" role="status" className="mb-4" title={t("certificates.revoked.title")}>
            {t("certificates.revoked.body")}
          </Alert>
        )}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <PrintCertificate />
          <a href={path} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line bg-card px-4 text-sm font-medium text-ink hover:bg-surface-2">
            <ExternalLink aria-hidden className="h-4 w-4" />
            {t("certificates.openCheck")}
          </a>
          <ValidityBadge revoked={c.revoked} t={t} />
        </div>
      </div>

      <CertificateSheet
        headingTag="h1"
        institution={c.institution_name}
        heading={c.title}
        name={c.recipient_name}
        body={c.body}
        signatoryName={c.signatory_name}
        signatoryTitle={c.signatory_title}
        language={c.language}
        number={c.number}
        date={printedDate(c.issued_on, c.language)}
        checkUrl={appUrl(path)}
        revoked={c.revoked}
        labels={sheetLabels(createT(messagesFor(c.language)))}
      />

      {m && (
        <Card className="no-print mt-5">
          <CardHeader title={t("certificates.manage.title")} description={t("certificates.manage.intro")} />
          <div className="space-y-5 p-4 sm:p-5">
            <DefList
              items={[
                [t("certificates.field.template"), m.template_name],
                ...(m.event_title ? ([[t("certificates.field.event"), m.event_title]] as [string, string][]) : []),
                ...(m.replaces ? [[t("certificates.manage.replaces"), link(m.replaces)] as [string, ReactNode]] : []),
                ...(m.replaced_by ? [[t("certificates.manage.replacedBy"), link(m.replaced_by)] as [string, ReactNode]] : []),
                ...(m.revoked_on
                  ? ([
                      [t("certificates.manage.revokedOn"), fmtDate(locale, m.revoked_on)],
                      [t("certificates.manage.reason"), m.revoke_reason],
                    ] as [string, string][])
                  : []),
              ]}
            />
            {c.revoked && !m.replaced_by && (
              <LinkButton href={`${base}/${c.id}/reissue`}>
                <RotateCcw aria-hidden className="h-4 w-4" />
                {t("certificates.reissue.title")}
              </LinkButton>
            )}
            {!c.revoked && (
              <details className="rounded-lg border border-line">
                <summary className="flex min-h-11 cursor-pointer items-center px-4 py-2 text-sm font-medium text-danger">{t("certificates.revoke.action")}</summary>
                <ActionForm action={revokeAction} confirm={t("certificates.revoke.confirm", { number: c.number })} className="space-y-3 border-t border-line p-4">
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="certificateId" value={c.id} />
                  <p className="text-sm text-ink-muted">{t("certificates.revoke.intro")}</p>
                  <TextareaField name="reason" label={t("certificates.revoke.reason")} hint={t("certificates.revoke.reasonHint")} required maxLength={500} />
                  <SubmitButton variant="danger">{t("certificates.revoke.action")}</SubmitButton>
                </ActionForm>
              </details>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
