import Link from "next/link";
import { notFound } from "next/navigation";
import { Inbox, PenLine } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { LEAVE_STATUSES, listLeaveRequests, listLeaveTypes } from "@/server/services/leave";
import { firstParam } from "../../classes/labels";
import { LeaveModuleOff, LeaveStatusBadge, LeaveTabs, UncoveredBadge, dayCount, leaveDates } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("leave.queue.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

/** HR queue. Opens on waiting requests; "all" shows the history. */
export default async function LeaveQueuePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}/leave/requests`;
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.queue.title")} t={t} />;
  if (!can(ctx, "leave.manage")) notFound();

  const f = {
    status: firstParam(sp.status) ?? "pending",
    q: firstParam(sp.q) ?? "",
    type: firstParam(sp.type) ?? "",
    from: firstParam(sp.from) ?? "",
    to: firstParam(sp.to) ?? "",
  };
  const [list, types] = await Promise.all([
    listLeaveRequests(ctx, { status: f.status, q: f.q, typeId: f.type, from: f.from, to: f.to, page: Number(firstParam(sp.page)) || 1 }),
    listLeaveTypes(ctx, { includeArchived: true }),
  ]);
  const filtered = !!(f.q || f.type || f.from || f.to) || f.status !== "pending";
  const pageHref = (page: number) => `${base}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page: String(page) })}`;
  const pages = Math.ceil(list.total / list.pageSize);

  return (
    <>
      <PageHeader
        title={t("leave.queue.title")}
        description={t("leave.queue.intro")}
        actions={
          <LinkButton href={`${base}/new`} variant="secondary">
            <PenLine aria-hidden className="h-4 w-4" />
            {t("leave.queue.record")}
          </LinkButton>
        }
      />
      <LeaveTabs ctx={ctx} active="queue" t={t} />

      <form method="get" action={base} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr_auto] lg:items-end">
        <div>
          <label htmlFor="lq-q" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.queue.search")}
          </label>
          <input id="lq-q" type="search" name="q" defaultValue={f.q} className={inputClass} />
        </div>
        <div>
          <label htmlFor="lq-status" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.queue.status")}
          </label>
          <select id="lq-status" name="status" defaultValue={f.status} className={inputClass}>
            <option value="all">{t("common.all")}</option>
            {LEAVE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`leave.status.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="lq-type" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.queue.type")}
          </label>
          <select id="lq-type" name="type" defaultValue={f.type} className={inputClass}>
            <option value="">{t("common.all")}</option>
            {types.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="lq-from" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.queue.from")}
          </label>
          <input id="lq-from" type="date" name="from" defaultValue={f.from} className={inputClass} />
        </div>
        <div>
          <label htmlFor="lq-to" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.queue.to")}
          </label>
          <input id="lq-to" type="date" name="to" defaultValue={f.to} className={inputClass} />
        </div>
        <button type="submit" className={buttonClass("primary")}>
          {t("common.filter")}
        </button>
      </form>

      <Card>
        <CardHeader title={t("leave.queue.count", { n: list.total })} actions={list.pending > 0 ? <Badge tone="warn">{t("leave.queue.waiting", { n: list.pending })}</Badge> : undefined} />
        {list.rows.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={t(filtered ? "leave.queue.emptyFiltered" : "leave.queue.empty")}
            body={filtered ? undefined : t("leave.queue.emptyBody")}
            actions={
              <LinkButton href={filtered ? base : `${base}?status=all`} variant="secondary">
                {t(filtered ? "common.clearFilters" : "leave.queue.showAll")}
              </LinkButton>
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/${r.id}`} className="flex flex-col gap-2 px-4 py-3 hover:bg-surface sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <span className="min-w-0">
                    <span className="block font-medium break-words text-ink">
                      {r.person_name} <span className="text-sm font-normal text-ink-muted">{r.employee_number}</span>
                    </span>
                    <span className="block text-sm text-ink">
                      {leaveDates(t, locale, r)} · {dayCount(t, r.days)}
                    </span>
                    <span className="block text-sm break-words text-ink-muted">
                      {r.type_name} · {t(r.is_paid ? "leave.paid" : "leave.unpaid")}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-2 sm:justify-end">
                    {r.uncovered > 0 && <UncoveredBadge n={r.uncovered} t={t} />}
                    <LeaveStatusBadge status={r.status} t={t} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {pages > 1 && (
        <nav className="mt-3 flex items-center justify-between gap-2 text-sm" aria-label={t("common.page", { page: list.page })}>
          {list.page > 1 ? (
            <LinkButton href={pageHref(list.page - 1)} variant="secondary" size="sm" className="min-h-10">
              {t("common.previous")}
            </LinkButton>
          ) : (
            <span />
          )}
          <span className="text-ink-muted">
            {list.page} / {pages}
          </span>
          {list.page < pages ? (
            <LinkButton href={pageHref(list.page + 1)} variant="secondary" size="sm" className="min-h-10">
              {t("common.next")}
            </LinkButton>
          ) : (
            <span />
          )}
        </nav>
      )}
    </>
  );
}
