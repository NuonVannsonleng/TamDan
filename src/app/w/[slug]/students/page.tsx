import Link from "next/link";
import { ArrowDown, ArrowUp, Plus, Search, Upload, Users } from "lucide-react";
import { Avatar, Card, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listStudents, type StudentFilters } from "@/server/services/students";
import { listCampuses } from "@/server/services/campuses";
import { listPeriods, listPrograms, listSections } from "@/server/services/academics";
import { intlLocale } from "@/lib/i18n";
import { AccountBadge, Pagination, StudentStatusBadge, fieldCls, fmtDate, hrefWith } from "./people-ui";

export const metadata = { title: "Students" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const SORTS = ["name", "-name", "number", "-number", "enrolled", "-enrolled"] as const;
const STATUSES = ["active", "withdrawn", "graduated", "archived"] as const;

export default async function StudentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const base = `/w/${slug}/students`;

  if (!moduleEnabled(ctx, "students") || !can(ctx, "students.view")) {
    return (
      <>
        <PageHeader title={t("people.students.title")} />
        <Card>
          <EmptyState
            icon={Users}
            title={t("people.denied.title")}
            body={ctx.teachingSectionIds.length ? t("people.denied.teacherBody") : t("people.denied.body")}
            actions={
              ctx.teachingSectionIds.length ? (
                <LinkButton href={`/w/${slug}/classes`} variant="secondary">
                  {t("people.denied.myClasses")}
                </LinkButton>
              ) : undefined
            }
          />
        </Card>
      </>
    );
  }

  const f = {
    q: one(sp.q).slice(0, 100),
    campus: one(sp.campus),
    program: one(sp.program),
    section: one(sp.section),
    period: one(sp.period),
    status: (STATUSES as readonly string[]).includes(one(sp.status)) ? one(sp.status) : "",
    sort: (SORTS as readonly string[]).includes(one(sp.sort)) ? (one(sp.sort) as StudentFilters["sort"]) : "name",
    page: Math.max(1, Number.parseInt(one(sp.page) || "1", 10) || 1),
  };
  const uuidOk = (s: string) => (/^[0-9a-f-]{36}$/i.test(s) ? s : undefined);
  const canAcademics = can(ctx, "academics.view");
  const [result, campuses, programs, sections, periods] = await Promise.all([
    listStudents(ctx, {
      q: f.q || undefined,
      campusId: uuidOk(f.campus),
      programId: uuidOk(f.program),
      sectionId: uuidOk(f.section),
      periodId: uuidOk(f.period),
      status: f.status || undefined,
      sort: f.sort,
      page: f.page,
      pageSize: 25,
    }),
    listCampuses(ctx),
    listPrograms(ctx),
    canAcademics ? listSections(ctx) : Promise.resolve([]),
    canAcademics ? listPeriods(ctx) : Promise.resolve([]),
  ]);
  const filtered = !!(f.q || f.campus || f.program || f.section || f.period || f.status);
  const state = { q: f.q, campus: f.campus, program: f.program, section: f.section, period: f.period, status: f.status, sort: f.sort === "name" ? "" : f.sort };
  const canCreate = can(ctx, "students.create");
  const canImport = can(ctx, "students.import");

  const sortHeader = (key: "name" | "number" | "enrolled", label: string) => {
    const active = f.sort === key || f.sort === `-${key}`;
    const desc = f.sort === `-${key}`;
    const next = active && !desc ? `-${key}` : key;
    return (
      <Th aria-sort={active ? (desc ? "descending" : "ascending") : "none"}>
        <Link href={hrefWith(base, { ...state, sort: next === "name" ? "" : next, page: "" })} className="inline-flex min-h-9 items-center gap-1 hover:text-ink">
          {label}
          {active && (desc ? <ArrowDown aria-hidden className="h-3.5 w-3.5" /> : <ArrowUp aria-hidden className="h-3.5 w-3.5" />)}
          <span className="sr-only">{t("people.sort.by", { field: label })}</span>
        </Link>
      </Th>
    );
  };

  const selectCls = fieldCls;
  return (
    <>
      <PageHeader
        title={t("people.students.title")}
        description={t("people.students.intro")}
        actions={
          <>
            {canCreate && (
              <LinkButton href={`${base}/new`}>
                <Plus aria-hidden className="h-4 w-4" />
                {t("people.students.add")}
              </LinkButton>
            )}
            {canImport && (
              <LinkButton href={`${base}/import`} variant="secondary">
                <Upload aria-hidden className="h-4 w-4" />
                {t("people.import.importCsv")}
              </LinkButton>
            )}
          </>
        }
      />

      <form method="get" action={base} role="search" className="mb-4 space-y-3" aria-label={t("people.students.filters")}>
        <div className="flex gap-2">
          <label className="relative block flex-1">
            <span className="sr-only">{t("people.students.searchLabel")}</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input name="q" type="search" defaultValue={f.q} placeholder={t("people.students.searchPlaceholder")} className={`${fieldCls} pl-9`} />
          </label>
          <button type="submit" className="inline-flex min-h-11 items-center rounded-lg bg-action px-4 text-sm font-medium text-white hover:bg-action-hover">
            {t("common.search")}
          </button>
        </div>
        <details className="rounded-lg border border-line bg-card" open={!!(f.campus || f.program || f.section || f.period || f.status)}>
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium">{t("people.students.moreFilters")}</summary>
          <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2 lg:grid-cols-3">
            <FilterSelect label={t("people.field.campus")} name="campus" value={f.campus} all={t("common.all")} options={campuses.map((c) => ({ value: c.id, label: c.name }))} cls={selectCls} />
            <FilterSelect label={t("people.field.program")} name="program" value={f.program} all={t("common.all")} options={programs.map((p) => ({ value: p.id, label: p.name }))} cls={selectCls} />
            {canAcademics && (
              <FilterSelect label={t("people.field.section")} name="section" value={f.section} all={t("common.all")} options={sections.map((s) => ({ value: s.id, label: s.course_code ? `${s.course_code} · ${s.name}` : s.name }))} cls={selectCls} />
            )}
            {canAcademics && (
              <FilterSelect label={t("people.field.period")} name="period" value={f.period} all={t("common.all")} options={periods.map((p) => ({ value: p.id, label: p.parent_id ? `— ${p.name}` : p.name }))} cls={selectCls} />
            )}
            <FilterSelect
              label={t("common.status")}
              name="status"
              value={f.status}
              all={t("people.students.statusCurrent")}
              options={STATUSES.map((s) => ({ value: s, label: t(`people.status.${s}`) }))}
              cls={selectCls}
            />
            <FilterSelect
              label={t("people.sort.label")}
              name="sort"
              value={f.sort === "name" ? "" : f.sort ?? ""}
              all={t("people.sort.name")}
              options={SORTS.filter((s) => s !== "name").map((s) => ({ value: s, label: t(`people.sort.${s}`) }))}
              cls={selectCls}
            />
            <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-3">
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
        {t("people.students.count", { count: result.total })}
      </p>

      <Card>
        {result.total === 0 ? (
          filtered ? (
            <EmptyState
              icon={Search}
              title={t("people.students.noMatch")}
              body={t("people.students.noMatchBody")}
              actions={
                <LinkButton href={base} variant="secondary">
                  {t("common.clearFilters")}
                </LinkButton>
              }
            />
          ) : (
            <EmptyState
              icon={Users}
              title={t("people.students.empty")}
              body={canCreate || canImport ? t("people.students.emptyBody") : t("people.students.emptyBodyReadOnly")}
              actions={
                <>
                  {canCreate && (
                    <LinkButton href={`${base}/new`}>
                      <Plus aria-hidden className="h-4 w-4" />
                      {t("people.students.add")}
                    </LinkButton>
                  )}
                  {canImport && (
                    <LinkButton href={`${base}/import`} variant="secondary">
                      <Upload aria-hidden className="h-4 w-4" />
                      {t("people.import.importCsv")}
                    </LinkButton>
                  )}
                </>
              }
            />
          )
        ) : (
          <>
            {/* Phones: a stacked list. */}
            <ul className="divide-y divide-line sm:hidden">
              {result.rows.map((r) => (
                <li key={r.person_id}>
                  <Link href={`${base}/${r.person_id}`} className="block min-h-11 px-4 py-3 hover:bg-surface-2">
                    <span className="flex items-start justify-between gap-3">
                      <Avatar name={r.display_name} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium text-ink">{r.display_name}</span>
                        {r.local_name && <span className="block break-words text-sm text-ink-muted" lang="km">{r.local_name}</span>}
                        <span className="block text-xs text-ink-muted">
                          {r.student_number}
                          {r.sections.length > 0 && ` · ${r.sections.join(", ")}`}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <StudentStatusBadge status={r.status} t={t} />
                        {!r.has_account && <AccountBadge status="none" t={t} />}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {/* Tablets and computers: a sortable table. */}
            <div className="hidden sm:block">
              <Table caption={t("people.students.title")}>
                <thead>
                  <tr>
                    {sortHeader("name", t("people.field.displayName"))}
                    {sortHeader("number", t("people.field.studentNumber"))}
                    <Th>{t("people.students.currentClasses")}</Th>
                    <Th>{t("people.field.campus")}</Th>
                    {sortHeader("enrolled", t("people.field.enrollmentDate"))}
                    <Th>{t("common.status")}</Th>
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
                            {r.local_name && <p className="text-sm text-ink-muted" lang="km">{r.local_name}</p>}
                            {r.latin_name && r.latin_name !== r.display_name && <p className="text-xs text-ink-muted">{r.latin_name}</p>}
                          </div>
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap font-mono text-xs">{r.student_number}</Td>
                      <Td>{r.sections.length ? r.sections.join(", ") : <span className="text-ink-muted">{t("people.students.notEnrolled")}</span>}</Td>
                      <Td>{r.campus_name}</Td>
                      <Td className="whitespace-nowrap">{fmtDate(r.enrollment_date, locale)}</Td>
                      <Td>
                        <div className="flex flex-col items-start gap-1">
                          <StudentStatusBadge status={r.status} t={t} />
                          {!r.has_account && <AccountBadge status="none" t={t} />}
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

function FilterSelect({
  label,
  name,
  value,
  all,
  options,
  cls,
}: {
  label: string;
  name: string;
  value: string;
  all: string;
  options: { value: string; label: string }[];
  cls: string;
}) {
  const id = `f-${name}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
      </label>
      <select id={id} name={name} defaultValue={value} className={cls}>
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
