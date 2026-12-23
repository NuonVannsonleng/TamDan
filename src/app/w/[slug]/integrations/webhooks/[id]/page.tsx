import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { FlaskConical, Send } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { DELIVERY_FILTERS, getEndpoint } from "@/server/services/integrations";
import { MAX_ATTEMPTS, PAUSE_AFTER_FAILURES } from "@/server/services/webhooks-core";
import { fmtDateTime } from "../../../attendance/format";
import { firstParam } from "../../../classes/labels";
import { hrefWith, Pagination, Tabs } from "../../../students/people-ui";
import { EditEndpointForm, EndpointButtons, RetryButton } from "../../client";
import { Code, DeliveryBadge, EndpointBadge, IntegrationsOff, SendingNote } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("integrations.hooks.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function EndpointPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: SP }) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!can(ctx, "integrations.manage")) notFound();
  if (!moduleEnabled(ctx, "integrations")) return <IntegrationsOff title={t("integrations.hooks.title")} t={t} />;
  const locale = await getLocale();
  const showParam = firstParam(sp.show) ?? "";
  const show = (DELIVERY_FILTERS as readonly string[]).includes(showParam) ? showParam : "";
  const { endpoint: e, deliveries, total, page, pageSize } = await getEndpoint(ctx, id, { show, page: Number(firstParam(sp.page)) }).catch((err) => {
    if (err instanceof AppError && err.code === "not_found") notFound();
    throw err;
  });
  const base = `/w/${slug}/integrations/webhooks/${e.id}`;
  const time = (d: Date) => fmtDateTime(locale, d, ctx.institution.timezone);
  return (
    <>
      <PageHeader
        title={<span className="break-words">{e.name}</span>}
        description={<span className="break-all">{e.url}</span>}
        back={{ href: `/w/${slug}/integrations`, label: t("integrations.back") }}
      />
      <div className="mb-5 flex flex-wrap items-start gap-3">
        <span className="inline-flex min-h-11 items-center">
          <EndpointBadge status={e.status} t={t} />
        </span>
        {e.status !== "removed" && <EndpointButtons slug={slug} id={e.id} status={e.status} requestKey={randomUUID()} />}
      </div>
      {e.status === "paused" && (
        <Alert tone="warning" className="mb-5" title={t(e.pause_reason === "manual" ? "integrations.hooks.pausedManual" : "integrations.hooks.pausedAuto")}>
          {t(e.pause_reason === "manual" ? "integrations.hooks.pausedManualBody" : "integrations.hooks.pausedAutoBody", { n: PAUSE_AFTER_FAILURES })}
        </Alert>
      )}
      {e.status === "removed" && (
        <Alert tone="info" className="mb-5">
          {t("integrations.hooks.removedBody")}
        </Alert>
      )}
      <SendingNote t={t} />

      <Tabs
        label={t("integrations.delivery.filter")}
        current={show}
        tabs={["", ...DELIVERY_FILTERS].map((k) => ({ key: k, label: t(`integrations.delivery.${k || "all"}`), href: hrefWith(base, { show: k }) }))}
      />
      <Card aria-labelledby="deliveries-title" className="mb-6">
        <CardHeader
          id="deliveries-title"
          title={t("integrations.delivery.title")}
          description={t("integrations.delivery.intro", { n: MAX_ATTEMPTS })}
          actions={e.status === "active" && e.failed > 0 ? <RetryButton slug={slug} endpointId={e.id} /> : undefined}
        />
        {deliveries.length === 0 ? (
          <EmptyState icon={Send} title={t("integrations.delivery.empty")} body={t("integrations.delivery.emptyBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {deliveries.map((d) => (
              <li key={d.id} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm font-medium text-ink">{t(`integrations.event.${d.type}`)}</h3>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                      <DeliveryBadge status={d.status} t={t} />
                      {d.simulated && d.status === "delivered" && (
                        <Badge tone="warn" icon={FlaskConical}>
                          {t("integrations.simulated.badge")}
                        </Badge>
                      )}
                      <time dateTime={new Date(d.created_at).toISOString()}>{time(d.created_at)}</time>
                      <span>{t("integrations.delivery.attempts", { n: d.attempts })}</span>
                    </p>
                    {d.reason && (
                      <p className="text-sm text-ink">
                        {t(`integrations.delivery.reason.${d.reason}`)}
                        {d.response_code !== null && ` (${t("integrations.delivery.code", { code: d.response_code })})`}
                      </p>
                    )}
                    {d.status === "queued" && d.attempts > 0 && <p className="text-sm text-ink-muted">{t("integrations.delivery.next", { time: time(d.next_attempt_at) })}</p>}
                  </div>
                  {d.status === "failed" && e.status === "active" && <RetryButton slug={slug} endpointId={e.id} deliveryId={d.id} />}
                </div>
                <details>
                  <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700">{t("integrations.delivery.payload")}</summary>
                  <p className="mb-2 break-all text-xs text-ink-muted">
                    {t("integrations.delivery.id")}: <code>{d.id}</code>
                  </p>
                  <Code label={t("integrations.delivery.payload")}>{d.payload}</Code>
                </details>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={page} pageSize={pageSize} total={total} t={t} href={(p) => hrefWith(base, { show, page: p > 1 ? p : "" })} />
      </Card>

      {e.status !== "removed" && (
        <Card aria-labelledby="settings-title" className="max-w-4xl">
          <CardHeader id="settings-title" title={t("integrations.hooks.settings")} />
          <div className="p-4 sm:p-5">
            <EditEndpointForm slug={slug} endpoint={{ id: e.id, name: e.name, event_types: e.event_types }} />
          </div>
        </Card>
      )}
    </>
  );
}
