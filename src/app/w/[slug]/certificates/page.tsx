import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, FilePlus2 } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader, buttonClass, cx } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { CERTIFICATE_STATES, canEditTemplates, listCertificates, listTemplates } from "@/server/services/certificates";
import { fmtDate } from "../attendance/format";
import { CertificatesOff, CertificateTabs, ValidityBadge, firstParam, type SP } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("certificates.title") };
}

export default async function CertificatesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "certificates")) return <CertificatesOff t={t} />;
  if (!can(ctx, "certificates.manage")) notFound();

  const base = `/w/${slug}/certificates`;
  const templates = await listTemplates(ctx);
  const usable = templates.some((x) => !x.archived);
  const state = CERTIFICATE_STATES.find((s) => s === firstParam(sp.state)) ?? "all";
  const q = firstParam(sp.q).slice(0, 80);
  const template = templates.find((x) => x.id === firstParam(sp.template))?.id ?? "";
  const list = await listCertificates(ctx, { q, state, templateId: template || undefined, page: Number(firstParam(sp.page)) || 1 });
  const href = (over: Record<string, string>) => `${base}?${new URLSearchParams(Object.entries({ state, q, template, ...over }).filter(([, v]) => v !== ""))}`;
  const filtered = !!q || !!template || state !== "all";
  const next = usable ? (
    <LinkButton href={`${base}/issue`}>
      <Award aria-hidden className="h-4 w-4" />
      {t("certificates.issue.title")}
    </LinkButton>
  ) : canEditTemplates(ctx) ? (
    <LinkButton href={`${base}/templates/new`}>
      <FilePlus2 aria-hidden className="h-4 w-4" />
      {t("certificates.template.new")}
    </LinkButton>
  ) : undefined;

  return (
    <>
      <PageHeader title={t("certificates.title")} description={t("certificates.intro")} actions={next} />
      <CertificateTabs slug={slug} active="issued" t={t} />
      <Card>
        <form method="get" role="search" action={base} className="grid gap-3 border-b border-line p-4 sm:flex sm:flex-wrap sm:items-end sm:px-5">
          <input type="hidden" name="state" value={state} />
          <div className="min-w-0 sm:flex-1 sm:basis-56">
            <label htmlFor="ce-q" className="mb-1 block text-sm font-medium text-ink">
              {t("certificates.list.search")}
            </label>
            <input id="ce-q" name="q" type="search" defaultValue={q} maxLength={80} className={inputClass} />
          </div>
          {templates.length > 1 && (
            <div className="min-w-0">
              <label htmlFor="ce-t" className="mb-1 block text-sm font-medium text-ink">
                {t("certificates.field.template")}
              </label>
              <select id="ce-t" name="template" defaultValue={template} className={inputClass}>
                <option value="">{t("common.all")}</option>
                {templates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button type="submit" className={buttonClass("secondary")}>
            {t("common.search")}
          </button>
          {filtered && (
            <Link href={base} className={buttonClass("ghost")}>
              {t("common.clearFilters")}
            </Link>
          )}
        </form>
        <nav aria-label={t("common.filter")} className="flex flex-wrap gap-2 border-b border-line px-4 py-3 sm:px-5">
          {CERTIFICATE_STATES.map((s) => (
            <Link
              key={s}
              href={href({ state: s })}
              aria-current={state === s ? "page" : undefined}
              className={cx(
                "inline-flex min-h-10 items-center rounded-full border px-3 text-sm",
                state === s ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
              )}
            >
              {t(s === "all" ? "common.all" : `certificates.state.${s}`)}
            </Link>
          ))}
        </nav>
        {list.rows.length === 0 ? (
          <EmptyState
            icon={Award}
            title={t(filtered ? "certificates.list.noMatch" : "certificates.list.empty")}
            body={t(filtered ? "certificates.list.noMatchBody" : usable ? "certificates.list.emptyBody" : canEditTemplates(ctx) ? "certificates.list.templateFirst" : "certificates.list.askTemplate")}
            actions={filtered ? undefined : next}
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((c) => (
              <li key={c.id}>
                <Link href={`${base}/${c.id}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 hover:bg-surface sm:px-5">
                  <span className="min-w-0">
                    <span className="block break-words font-medium text-ink">{c.recipient_name}</span>
                    <span className="block break-words text-sm text-ink-muted">{[c.template_name, c.event_title].filter(Boolean).join(" · ")}</span>
                    <span className="block text-xs tabular-nums text-ink-muted">
                      {c.number} · {fmtDate(locale, c.issued_on)}
                    </span>
                  </span>
                  <ValidityBadge revoked={c.revoked} t={t} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list.pages > 1 && (
          <nav aria-label={t("certificates.list.pages")} className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm">
            {list.page > 1 ? (
              <Link href={href({ page: String(list.page - 1) })} className={buttonClass("secondary")}>
                {t("common.previous")}
              </Link>
            ) : (
              <span />
            )}
            <span>{t("certificates.list.pageOf", { page: list.page, pages: list.pages, count: list.total })}</span>
            {list.page < list.pages ? (
              <Link href={href({ page: String(list.page + 1) })} className={buttonClass("secondary")}>
                {t("common.next")}
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </Card>
      <p className="mt-4 text-xs text-ink-muted">{t("certificates.notOfficial")}</p>
    </>
  );
}
