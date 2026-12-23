import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpen, CalendarPlus, KeyRound, Plus, Webhook } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listApiKeys, listEndpoints } from "@/server/services/integrations";
import { fmtDate, fmtDateTime } from "../attendance/format";
import { RevokeKeyButton } from "./client";
import { EndpointBadge, EndpointCounts, IntegrationsOff, KeyBadge, SendingNote } from "./parts";

export async function generateMetadata() {
  return { title: (await getT())("integrations.title") };
}

export default async function IntegrationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!can(ctx, "integrations.manage")) notFound();
  if (!moduleEnabled(ctx, "integrations")) return <IntegrationsOff title={t("integrations.title")} t={t} />;
  const locale = await getLocale();
  const [keys, endpoints] = await Promise.all([listApiKeys(ctx), listEndpoints(ctx)]);
  const base = `/w/${slug}/integrations`;
  const time = (d: Date) => fmtDateTime(locale, d, ctx.institution.timezone);
  return (
    <div className="space-y-6">
      <PageHeader title={t("integrations.title")} description={t("integrations.intro")} />

      <Card aria-labelledby="keys-title">
        <CardHeader
          id="keys-title"
          title={t("integrations.keys.title")}
          description={t("integrations.keys.intro")}
          actions={
            <>
              <LinkButton href={`${base}/api`} variant="secondary">
                <BookOpen aria-hidden className="h-4 w-4" />
                {t("integrations.keys.docs")}
              </LinkButton>
              <LinkButton href={`${base}/keys/new`}>
                <Plus aria-hidden className="h-4 w-4" />
                {t("integrations.keys.new")}
              </LinkButton>
            </>
          }
        />
        {keys.length === 0 ? (
          <EmptyState icon={KeyRound} title={t("integrations.keys.empty")} body={t("integrations.keys.emptyBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {keys.map((k) => (
              <li key={k.id} className="space-y-2 px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="flex flex-wrap items-center gap-2 font-medium text-ink">
                      <span className="min-w-0 break-words">{k.name}</span>
                      <KeyBadge state={k.state} t={t} />
                    </h3>
                    <p className="text-sm text-ink-muted">
                      <code className="text-xs">{k.key_prefix}…</code> · {t("integrations.keys.expires", { date: fmtDate(locale, k.expires_on) })}
                    </p>
                    <p className="text-sm text-ink-muted">
                      {k.last_used_at ? t("integrations.keys.lastUsed", { time: time(k.last_used_at) }) : t("integrations.keys.neverUsed")}
                    </p>
                    <p className="text-xs text-ink-muted">{t("integrations.keys.createdBy", { date: time(k.created_at), name: k.created_by_name })}</p>
                  </div>
                  {k.state !== "revoked" && <RevokeKeyButton slug={slug} keyId={k.id} />}
                </div>
                <ul className="flex flex-wrap gap-1.5" aria-label={t("integrations.keys.scopes")}>
                  {k.scopes.map((s) => (
                    <li key={s}>
                      <Badge>{t(`integrations.scope.${s}`)}</Badge>
                    </li>
                  ))}
                </ul>
                <details>
                  <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700">{t("integrations.keys.usage")}</summary>
                  {k.usage.length === 0 ? (
                    <p className="text-sm text-ink-muted">{t("integrations.keys.noUsage")}</p>
                  ) : (
                    <table className="w-full max-w-xl text-left text-sm">
                      <thead className="text-xs text-ink-muted">
                        <tr>
                          <th scope="col" className="py-1.5 pr-2 font-medium">{t("integrations.keys.day")}</th>
                          <th scope="col" className="py-1.5 pr-2 font-medium">{t("integrations.keys.resource")}</th>
                          <th scope="col" className="py-1.5 pr-2 text-right font-medium">{t("integrations.keys.requests")}</th>
                          <th scope="col" className="py-1.5 text-right font-medium">{t("integrations.keys.records")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {k.usage.map((u) => (
                          <tr key={`${u.day}-${u.resource}`} className="border-t border-line">
                            <td className="py-1.5 pr-2">{fmtDate(locale, u.day)}</td>
                            <td className="break-words py-1.5 pr-2">{t(`integrations.scope.${u.resource}`)}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{u.requests}</td>
                            <td className="py-1.5 text-right tabular-nums">{u.records}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card aria-labelledby="hooks-title">
        <CardHeader
          id="hooks-title"
          title={t("integrations.hooks.title")}
          description={t("integrations.hooks.intro")}
          actions={
            <LinkButton href={`${base}/webhooks/new`}>
              <Plus aria-hidden className="h-4 w-4" />
              {t("integrations.hooks.new")}
            </LinkButton>
          }
        />
        <div className="px-4 pt-4 sm:px-5">
          <SendingNote t={t} />
        </div>
        {endpoints.length === 0 ? (
          <EmptyState icon={Webhook} title={t("integrations.hooks.empty")} body={t("integrations.hooks.emptyBody")} />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {endpoints.map((e) => (
              <li key={e.id} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`${base}/webhooks/${e.id}`} className="inline-flex min-h-11 min-w-0 items-center break-words font-medium text-ink underline underline-offset-2 hover:text-brand-700">
                    {e.name}
                  </Link>
                  <EndpointBadge status={e.status} t={t} />
                </div>
                <p className="mb-2 break-all text-sm text-ink-muted">{e.url}</p>
                <EndpointCounts e={e} t={t} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card aria-labelledby="calendar-title">
        <CardHeader id="calendar-title" title={t("integrations.calendar.cardTitle")} description={t("integrations.calendar.cardBody")} />
        <p className="flex items-start gap-2 px-4 py-4 text-sm text-ink-muted sm:px-5">
          <CalendarPlus aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          {t("integrations.calendar.keepPrivateBody")}
        </p>
      </Card>
    </div>
  );
}
