import Link from "next/link";
import { notFound } from "next/navigation";
import { DoorClosed, DoorOpen, Inbox, ShieldAlert } from "lucide-react";
import { Alert, Card, CardHeader, DefList, EmptyState, PageHeader, Table, Td, Th, cx } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listApplications, STAFF_STATUSES } from "@/server/services/admissions";
import { listCampuses } from "@/server/services/campuses";
import { listPrograms } from "@/server/services/academics";
import { appUrl } from "@/server/auth/mail";
import { intlLocale } from "@/lib/i18n";
import { ApplicationStatusBadge, CycleStatusBadge, fmtDate, fmtDateTime } from "../ui";
import { CopyLink, CycleForm } from "../client";
import { setCycleStatusAction } from "../actions";

export const metadata = { title: "Admission cycle" };

type SP = Record<string, string | string[] | undefined>;

export default async function CyclePage({ params, searchParams }: { params: Promise<{ slug: string; cycleId: string }>; searchParams: Promise<SP> }) {
  const { slug, cycleId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/admissions`;
  const back = { href: base, label: t("admissions.title") };

  if (!moduleEnabled(ctx, "admissions") || !can(ctx, "admissions.view")) {
    return (
      <>
        <PageHeader title={t("admissions.title")} back={back} />
        <Card>
          <EmptyState icon={ShieldAlert} title={t("admissions.denied.title")} body={t("admissions.denied.body")} />
        </Card>
      </>
    );
  }

  const statusParam = Array.isArray(sp.status) ? sp.status[0] : sp.status;
  const status = (STAFF_STATUSES as readonly string[]).includes(statusParam ?? "") ? statusParam! : "";
  let data: Awaited<ReturnType<typeof listApplications>>;
  try {
    data = await listApplications(ctx, cycleId, { status: status || undefined });
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const { cycle, rows, counts } = data;
  const canManage = can(ctx, "admissions.manage") && inCampusScope(ctx, "admissions.manage", cycle.campus_id);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const [campuses, programs] = canManage ? await Promise.all([listCampuses(ctx), listPrograms(ctx)]) : [[], []];
  const full = cycle.capacity !== null && cycle.placed >= cycle.capacity;

  return (
    <>
      <PageHeader
        title={cycle.name}
        description={[cycle.program_name, cycle.campus_name].filter(Boolean).join(" · ")}
        back={back}
        actions={
          canManage ? (
            cycle.status === "open" ? (
              <ActionButton action={setCycleStatusAction} hidden={{ slug, cycleId, status: "closed" }} confirm={t("admissions.cycle.closeConfirm")} variant="secondary" size="md">
                <DoorClosed aria-hidden className="h-4 w-4" />
                {t("admissions.cycle.close")}
              </ActionButton>
            ) : (
              <ActionButton action={setCycleStatusAction} hidden={{ slug, cycleId, status: "open" }} variant="primary" size="md">
                <DoorOpen aria-hidden className="h-4 w-4" />
                {t("admissions.cycle.open")}
              </ActionButton>
            )
          ) : undefined
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={t("admissions.cycle.details")} actions={<CycleStatusBadge status={cycle.status} openNow={cycle.is_open_now} t={t} />} />
          <div className="space-y-4 p-4 sm:p-5">
            <DefList
              items={[
                [t("admissions.cycle.opensOn"), fmtDate(cycle.opens_on, locale)],
                [t("admissions.cycle.closesOn"), fmtDate(cycle.closes_on, locale)],
                [t("admissions.cycle.capacity"), cycle.capacity ? t("admissions.cycles.placedOf", { placed: cycle.placed, capacity: cycle.capacity }) : t("admissions.cycle.noCapacity")],
                [t("admissions.cycle.program"), cycle.program_name ?? t("admissions.cycle.noProgram")],
              ]}
            />
            {cycle.instructions && (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{t("admissions.cycle.instructions")}</p>
                <p className="mt-0.5 whitespace-pre-line break-words text-sm text-ink">{cycle.instructions}</p>
              </div>
            )}
            {full && <Alert tone="warning">{t("admissions.cycle.fullNotice")}</Alert>}
          </div>
        </Card>
        <Card>
          <CardHeader title={t("admissions.cycle.publicLink")} />
          <div className="space-y-3 p-4 sm:p-5">
            <CopyLink url={appUrl(`/apply/${slug}`)} label={t("admissions.cycle.publicLinkLabel")} />
            <p className="text-sm text-ink-muted">{cycle.is_open_now ? t("admissions.cycle.publicLinkOpen") : t("admissions.cycle.publicLinkHidden")}</p>
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title={t("admissions.applications.title")} description={t("admissions.applications.intro")} />
        <nav aria-label={t("admissions.applications.filter")} className="flex flex-wrap gap-2 border-b border-line px-4 py-3 sm:px-5">
          {[["", total] as const, ...STAFF_STATUSES.map((s) => [s, counts[s] ?? 0] as const)].map(([s, n]) => (
            <Link
              key={s || "all"}
              href={s ? `${base}/${cycleId}?status=${s}` : `${base}/${cycleId}`}
              aria-current={status === s ? "page" : undefined}
              className={cx(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm",
                status === s ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "border-line bg-white text-ink hover:bg-surface-2",
              )}
            >
              {s ? t(`admissions.status.${s}`) : t("common.all")}
              <span className="tabular-nums text-ink-muted">{n}</span>
            </Link>
          ))}
        </nav>
        {rows.length === 0 ? (
          <EmptyState icon={Inbox} title={status ? t("admissions.applications.noneWithStatus") : t("admissions.applications.empty")} body={status ? undefined : t("admissions.applications.emptyBody")} />
        ) : (
          <>
            <ul className="divide-y divide-line sm:hidden">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/applications/${r.id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block break-words font-medium text-ink">
                          {r.given_name} {r.family_name}
                        </span>
                        {r.local_name && (
                          <span className="block break-words text-sm text-ink-muted" lang="km">
                            {r.local_name}
                          </span>
                        )}
                        <span className="block text-xs text-ink-muted">{t("admissions.applications.submittedOn", { date: fmtDateTime(r.submitted_at, locale, ctx.institution.timezone) })}</span>
                      </span>
                      <ApplicationStatusBadge status={r.status} t={t} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
              <Table caption={t("admissions.applications.title")}>
                <thead>
                  <tr>
                    <Th>{t("admissions.field.applicant")}</Th>
                    <Th>{t("admissions.applications.submitted")}</Th>
                    <Th>{t("admissions.applications.decided")}</Th>
                    <Th>{t("common.status")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-surface">
                      <Td>
                        <Link href={`${base}/applications/${r.id}`} className="font-medium text-brand-800 hover:underline">
                          {r.given_name} {r.family_name}
                        </Link>
                        {r.local_name && (
                          <p className="text-sm text-ink-muted" lang="km">
                            {r.local_name}
                          </p>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap">{fmtDateTime(r.submitted_at, locale, ctx.institution.timezone)}</Td>
                      <Td className="whitespace-nowrap">{fmtDateTime(r.decided_at, locale, ctx.institution.timezone) || "—"}</Td>
                      <Td>
                        <ApplicationStatusBadge status={r.status} t={t} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Card>

      {canManage && (
        <Card className="mt-4">
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium sm:px-5">{t("admissions.cycle.edit")}</summary>
            <div className="border-t border-line p-4 sm:p-6">
              <CycleForm
                slug={slug}
                cycleId={cycleId}
                campusLocked={cycle.applications > 0}
                campuses={campuses.filter((c) => inCampusScope(ctx, "admissions.manage", c.id) || c.id === cycle.campus_id).map((c) => ({ value: c.id, label: c.name }))}
                programs={programs.map((p) => ({ value: p.id, label: p.name }))}
                initial={{
                  name: cycle.name,
                  campusId: cycle.campus_id,
                  programId: cycle.program_id ?? "",
                  opensOn: cycle.opens_on,
                  closesOn: cycle.closes_on,
                  capacity: cycle.capacity ? String(cycle.capacity) : "",
                  instructions: cycle.instructions ?? "",
                }}
              />
            </div>
          </details>
        </Card>
      )}
    </>
  );
}
