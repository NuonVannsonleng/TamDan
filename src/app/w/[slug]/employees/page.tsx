import Link from "next/link";
import { GraduationCap, Plus, Search, Upload, UsersRound } from "lucide-react";
import { Avatar, Badge, Card, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listDepartments, listEmployees } from "@/server/services/employees";
import { listCampuses } from "@/server/services/campuses";
import { AccountBadge, EmployeeStatusBadge, Pagination, fieldCls, hrefWith } from "../students/people-ui";

export const metadata = { title: "Employees" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const uuidOk = (s: string) => (/^[0-9a-f-]{36}$/i.test(s) ? s : undefined);

export default async function EmployeesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}/employees`;

  if (!moduleEnabled(ctx, "employees") || !can(ctx, "employees.view")) {
    return (
      <>
        <PageHeader title={t("people.employees.title")} />
        <Card>
          <EmptyState icon={UsersRound} title={t("people.denied.title")} body={t("people.denied.body")} />
        </Card>
      </>
    );
  }

  const f = {
    q: one(sp.q).slice(0, 100),
    department: one(sp.department),
    campus: one(sp.campus),
    status: ["active", "offboarded"].includes(one(sp.status)) ? one(sp.status) : "",
    educators: one(sp.educators) === "1" ? "1" : "",
    page: Math.max(1, Number.parseInt(one(sp.page) || "1", 10) || 1),
  };
  const [result, departments, campuses] = await Promise.all([
    listEmployees(ctx, {
      q: f.q || undefined,
      departmentId: uuidOk(f.department),
      campusId: uuidOk(f.campus),
      status: f.status || undefined,
      educators: f.educators === "1",
      page: f.page,
      pageSize: 25,
    }),
    listDepartments(ctx),
    listCampuses(ctx),
  ]);
  const filtered = !!(f.q || f.department || f.campus || f.status || f.educators);
  const state = { q: f.q, department: f.department, campus: f.campus, status: f.status, educators: f.educators };
  const canCreate = can(ctx, "employees.create");
  const canImport = can(ctx, "employees.import");

  const addActions = (
    <>
      {canCreate && (
        <LinkButton href={`${base}/new`}>
          <Plus aria-hidden className="h-4 w-4" />
          {t("people.employees.add")}
        </LinkButton>
      )}
      {canImport && (
        <LinkButton href={`${base}/import`} variant="secondary">
          <Upload aria-hidden className="h-4 w-4" />
          {t("people.import.importCsv")}
        </LinkButton>
      )}
    </>
  );

  return (
    <>
      <PageHeader title={t("people.employees.title")} description={t("people.employees.intro")} actions={addActions} />

      <form method="get" action={base} role="search" className="mb-4 space-y-3" aria-label={t("people.employees.filters")}>
        <div className="flex gap-2">
          <label className="relative block flex-1">
            <span className="sr-only">{t("people.employees.searchLabel")}</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input name="q" type="search" defaultValue={f.q} placeholder={t("people.employees.searchPlaceholder")} className={`${fieldCls} pl-9`} />
          </label>
          <button type="submit" className="inline-flex min-h-11 items-center rounded-lg bg-action px-4 text-sm font-medium text-white hover:bg-action-hover">
            {t("common.search")}
          </button>
        </div>
        <details className="rounded-lg border border-line bg-card" open={!!(f.department || f.campus || f.status || f.educators)}>
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium">{t("people.students.moreFilters")}</summary>
          <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2 lg:grid-cols-4">
            <Select label={t("people.field.department")} name="department" value={f.department} all={t("common.all")} options={departments.map((d) => ({ value: d.id, label: d.name }))} />
            <Select label={t("people.field.campus")} name="campus" value={f.campus} all={t("common.all")} options={campuses.map((c) => ({ value: c.id, label: c.name }))} />
            <Select
              label={t("common.status")}
              name="status"
              value={f.status}
              all={t("common.all")}
              options={[
                { value: "active", label: t("people.employees.status.active") },
                { value: "offboarded", label: t("people.employees.status.offboarded") },
              ]}
            />
            <div className="flex items-end">
              <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                <input type="checkbox" name="educators" value="1" defaultChecked={f.educators === "1"} className="h-5 w-5 accent-brand-700" />
                {t("people.employees.educatorsOnly")}
              </label>
            </div>
            <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-4">
              <button type="submit" className="inline-flex min-h-11 items-center rounded-lg bg-action px-4 text-sm font-medium text-white hover:bg-action-hover">
                {t("people.students.applyFilters")}
              </button>
              {filtered && (
                <Link href={base} className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium text-brand-700 hover:underline">
                  {t("common.clearFilters")}
                </Link>
              )}
            </div>
          </div>
        </details>
      </form>

      <p className="mb-2 text-sm text-ink-muted" aria-live="polite">
        {t("people.employees.count", { count: result.total })}
      </p>

      <Card>
        {result.total === 0 ? (
          filtered ? (
            <EmptyState
              icon={Search}
              title={t("people.employees.noMatch")}
              body={t("people.students.noMatchBody")}
              actions={
                <LinkButton href={base} variant="secondary">
                  {t("common.clearFilters")}
                </LinkButton>
              }
            />
          ) : (
            <EmptyState icon={UsersRound} title={t("people.employees.empty")} body={t("people.employees.emptyBody")} actions={canCreate || canImport ? addActions : undefined} />
          )
        ) : (
          <>
            <ul className="divide-y divide-line sm:hidden">
              {result.rows.map((r) => (
                <li key={r.person_id}>
                  <Link href={`${base}/${r.person_id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2">
                    <span className="flex items-start justify-between gap-3">
                      <Avatar name={r.display_name} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium">{r.display_name}</span>
                        {r.local_name && (
                          <span className="block text-sm text-ink-muted" lang="km">
                            {r.local_name}
                          </span>
                        )}
                        <span className="block text-xs text-ink-muted">
                          {r.employee_number} · {r.job_title}
                          {r.department_name && ` · ${r.department_name}`}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <EmployeeStatusBadge status={r.status} t={t} />
                        <AccountBadge status={r.account_status} t={t} />
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
              <Table caption={t("people.employees.title")}>
                <thead>
                  <tr>
                    <Th>{t("people.field.displayName")}</Th>
                    <Th>{t("people.field.employeeNumber")}</Th>
                    <Th>{t("people.field.jobTitle")}</Th>
                    <Th>{t("people.field.campuses")}</Th>
                    <Th className="text-right">{t("people.employees.activeClasses")}</Th>
                    <Th>{t("people.employees.access")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => (
                    <tr key={r.person_id} className="hover:bg-surface">
                      <Td>
                        <div className="flex items-center gap-3">
                          <Avatar name={r.display_name} />
                          <div className="min-w-0">
                            <Link href={`${base}/${r.person_id}`} className="font-medium text-brand-800 hover:underline">
                              {r.display_name}
                            </Link>
                            {r.local_name && (
                              <p className="text-sm text-ink-muted" lang="km">
                                {r.local_name}
                              </p>
                            )}
                          </div>
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap font-mono text-xs">{r.employee_number}</Td>
                      <Td>
                        {r.job_title}
                        {r.department_name && <p className="text-xs text-ink-muted">{r.department_name}</p>}
                        {r.is_educator && (
                          <span className="mt-1 block">
                            <Badge tone="brand" icon={GraduationCap}>
                              {t("people.employees.educator")}
                            </Badge>
                          </span>
                        )}
                      </Td>
                      <Td>{r.campuses.join(", ") || <span className="text-ink-muted">{t("common.notSet")}</span>}</Td>
                      <Td className="text-right tabular-nums">{r.active_classes}</Td>
                      <Td>
                        <div className="flex flex-col items-start gap-1">
                          <EmployeeStatusBadge status={r.status} t={t} />
                          <AccountBadge status={r.account_status} t={t} />
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <Pagination page={result.page} pageSize={result.pageSize} total={result.total} t={t} href={(p) => hrefWith(base, { ...state, page: p > 1 ? p : "" })} />
          </>
        )}
      </Card>
    </>
  );
}

function Select({ label, name, value, all, options }: { label: string; name: string; value: string; all: string; options: { value: string; label: string }[] }) {
  const id = `f-${name}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <select id={id} name={name} defaultValue={value} className={fieldCls}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
