import Link from "next/link";
import { ClipboardList, Plus, ShieldAlert } from "lucide-react";
import { Card, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listCycles } from "@/server/services/admissions";
import { intlLocale } from "@/lib/i18n";
import { CycleStatusBadge, fmtDate } from "./ui";

export const metadata = { title: "Admissions" };

export default async function AdmissionsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/admissions`;

  if (!moduleEnabled(ctx, "admissions") || !can(ctx, "admissions.view")) {
    return (
      <>
        <PageHeader title={t("admissions.title")} />
        <Card>
          <EmptyState
            icon={ShieldAlert}
            title={moduleEnabled(ctx, "admissions") ? t("admissions.denied.title") : t("admissions.denied.moduleOff")}
            body={moduleEnabled(ctx, "admissions") ? t("admissions.denied.body") : t("admissions.denied.moduleOffBody")}
          />
        </Card>
      </>
    );
  }

  const cycles = await listCycles(ctx);
  const canManage = can(ctx, "admissions.manage");
  const capacityText = (c: (typeof cycles)[number]) => (c.capacity ? t("admissions.cycles.placedOf", { placed: c.placed, capacity: c.capacity }) : t("admissions.cycles.placed", { placed: c.placed }));

  return (
    <>
      <PageHeader
        title={t("admissions.title")}
        description={t("admissions.intro")}
        actions={
          canManage ? (
            <LinkButton href={`${base}/new`}>
              <Plus aria-hidden className="h-4 w-4" />
              {t("admissions.cycles.new")}
            </LinkButton>
          ) : undefined
        }
      />
      <Card>
        {cycles.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={t("admissions.cycles.empty")}
            body={canManage ? t("admissions.cycles.emptyBody") : t("admissions.cycles.emptyBodyReadOnly")}
            actions={
              canManage ? (
                <LinkButton href={`${base}/new`}>
                  <Plus aria-hidden className="h-4 w-4" />
                  {t("admissions.cycles.new")}
                </LinkButton>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-line sm:hidden">
              {cycles.map((c) => (
                <li key={c.id}>
                  <Link href={`${base}/${c.id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block break-words font-medium text-ink">{c.name}</span>
                        <span className="block text-sm text-ink-muted">
                          {[c.program_name, c.campus_name].filter(Boolean).join(" · ")}
                        </span>
                        <span className="block text-xs text-ink-muted">
                          {fmtDate(c.opens_on, locale)} – {fmtDate(c.closes_on, locale)}
                        </span>
                        <span className="block text-xs text-ink-muted">
                          {t("admissions.cycles.applicationsCount", { count: c.applications })} · {capacityText(c)}
                        </span>
                      </span>
                      <CycleStatusBadge status={c.status} openNow={c.is_open_now} t={t} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
              <Table caption={t("admissions.cycles.title")}>
                <thead>
                  <tr>
                    <Th>{t("admissions.cycle.name")}</Th>
                    <Th>{t("admissions.cycle.campus")}</Th>
                    <Th>{t("admissions.cycles.dates")}</Th>
                    <Th>{t("admissions.cycles.applications")}</Th>
                    <Th>{t("admissions.cycles.places")}</Th>
                    <Th>{t("common.status")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {cycles.map((c) => (
                    <tr key={c.id} className="hover:bg-surface">
                      <Td>
                        <Link href={`${base}/${c.id}`} className="font-medium text-brand-800 hover:underline">
                          {c.name}
                        </Link>
                        {c.program_name && <p className="text-xs text-ink-muted">{c.program_name}</p>}
                      </Td>
                      <Td>{c.campus_name}</Td>
                      <Td className="whitespace-nowrap">
                        {fmtDate(c.opens_on, locale)} – {fmtDate(c.closes_on, locale)}
                      </Td>
                      <Td className="tabular-nums">{c.applications}</Td>
                      <Td className="tabular-nums">{capacityText(c)}</Td>
                      <Td>
                        <CycleStatusBadge status={c.status} openNow={c.is_open_now} t={t} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
