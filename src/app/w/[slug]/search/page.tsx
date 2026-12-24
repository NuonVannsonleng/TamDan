// Scoped search: students, employees and classes the caller may see. Each service applies the
// caller's permissions and campus scope; nothing outside this institution is ever searched.
import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { BookOpen, Search, Users, UsersRound } from "lucide-react";
import { Card, CardHeader, ClassTile, EmptyState, PageHeader } from "@/components/ui";
import { PersonAvatar } from "@/components/person";
import { PersonLink } from "@/components/person-link";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { searchScope } from "@/server/services/quick-search";
import { searchStudents } from "@/server/services/students";
import { listEmployees } from "@/server/services/employees";
import { listSections } from "@/server/services/academics";
import { StudentStatusBadge, EmployeeStatusBadge, fieldCls } from "../students/people-ui";

export const metadata = { title: "Search" };

type SP = Record<string, string | string[] | undefined>;
const LIMIT = 10;

export default async function SearchPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const q = ((Array.isArray(sp.q) ? sp.q[0] : sp.q) ?? "").trim().slice(0, 100);
  const w = `/w/${slug}`;

  const { students: canStudents, employees: canEmployees, classes: canSections } = searchScope(ctx);

  const [students, employees, sections] = q
    ? await Promise.all([
        canStudents ? searchStudents(ctx, q, LIMIT) : Promise.resolve(null),
        canEmployees ? listEmployees(ctx, { q, pageSize: LIMIT }) : Promise.resolve(null),
        canSections ? listSections(ctx, { q }) : Promise.resolve(null),
      ])
    : [null, null, null];
  const nothing = !!q && !students?.total && !employees?.total && !sections?.length;
  const nothingSearchable = !canStudents && !canEmployees && !canSections;

  return (
    <>
      <PageHeader title={t("search.title")} description={t("search.hint")} />
      <form method="get" action={`${w}/search`} role="search" className="mb-5 flex gap-2">
        <label className="relative block flex-1">
          <span className="sr-only">{t("common.search")}</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input name="q" type="search" defaultValue={q} placeholder={t("search.placeholder")} className={`${fieldCls} pl-9`} autoFocus={!q} />
        </label>
        <button type="submit" className="inline-flex min-h-11 items-center rounded-lg bg-action px-4 text-sm font-medium text-white hover:bg-action-hover">
          {t("common.search")}
        </button>
      </form>

      {nothingSearchable ? (
        <Card>
          <EmptyState icon={Search} title={t("people.search.nothingSearchable")} />
        </Card>
      ) : !q ? (
        <Card>
          <EmptyState icon={Search} title={t("people.search.start")} body={t("search.hint")} />
        </Card>
      ) : nothing ? (
        <Card>
          <EmptyState icon={Search} title={t("search.noResults", { q })} body={t("people.search.noResultsBody")} />
        </Card>
      ) : (
        <div className="space-y-5">
          {students && students.total > 0 && (
            <Card>
              <CardHeader
                title={
                  <span className="inline-flex items-center gap-2">
                    <Users aria-hidden className="h-4 w-4" />
                    {t("people.search.students", { count: students.total })}
                  </span>
                }
                actions={
                  can(ctx, "students.view") && students.total > LIMIT ? (
                    <Link href={`${w}/students?q=${encodeURIComponent(q)}`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
                      {t("people.search.seeAll", { count: students.total })}
                    </Link>
                  ) : undefined
                }
              />
              <ul className="divide-y divide-line">
                {students.rows.map((s) => (
                  <li key={s.person_id}>
                    <ResultLink href={`${w}/students/${s.person_id}`} person={{ kind: "student", id: s.person_id, name: s.display_name }}>
                      <PersonAvatar kind="student" id={s.person_id} name={s.display_name} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium">{s.display_name}</span>
                        {s.local_name && (
                          <span className="block text-sm text-ink-muted" lang="km">
                            {s.local_name}
                          </span>
                        )}
                        <span className="block font-mono text-xs text-ink-muted">{s.student_number}</span>
                      </span>
                      {s.status !== "active" && <StudentStatusBadge status={s.status} t={t} />}
                    </ResultLink>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {employees && employees.total > 0 && (
            <Card>
              <CardHeader
                title={
                  <span className="inline-flex items-center gap-2">
                    <UsersRound aria-hidden className="h-4 w-4" />
                    {t("people.search.employees", { count: employees.total })}
                  </span>
                }
                actions={
                  employees.total > LIMIT ? (
                    <Link href={`${w}/employees?q=${encodeURIComponent(q)}`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline">
                      {t("people.search.seeAll", { count: employees.total })}
                    </Link>
                  ) : undefined
                }
              />
              <ul className="divide-y divide-line">
                {employees.rows.map((e) => (
                  <li key={e.person_id}>
                    <ResultLink href={`${w}/employees/${e.person_id}`} person={{ kind: "employee", id: e.person_id, name: e.display_name }}>
                      <PersonAvatar kind="employee" id={e.person_id} name={e.display_name} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium">{e.display_name}</span>
                        {e.local_name && (
                          <span className="block text-sm text-ink-muted" lang="km">
                            {e.local_name}
                          </span>
                        )}
                        <span className="block text-xs text-ink-muted">
                          <span className="font-mono">{e.employee_number}</span> · {e.job_title}
                        </span>
                      </span>
                      {e.status !== "active" && <EmployeeStatusBadge status={e.status} t={t} />}
                    </ResultLink>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {sections && sections.length > 0 && (
            <Card>
              <CardHeader
                title={
                  <span className="inline-flex items-center gap-2">
                    <BookOpen aria-hidden className="h-4 w-4" />
                    {t("people.search.classes", { count: sections.length })}
                  </span>
                }
              />
              <ul className="divide-y divide-line">
                {sections.slice(0, LIMIT).map((s) => (
                  <li key={s.id}>
                    <ResultLink href={`${w}/classes/${s.id}`}>
                      <ClassTile name={s.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{s.course_code ? `${s.course_code} · ${s.name}` : s.name}</span>
                        <span className="block text-xs text-ink-muted">
                          {[s.course_name, s.period_name, s.campus_name].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </ResultLink>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

function ResultLink({ href, person, children }: { href: string; person?: ComponentProps<typeof PersonLink>["person"]; children: ReactNode }) {
  const cls = "flex min-h-11 items-center gap-3 px-4 py-2.5 hover:bg-surface-2 sm:px-5";
  return person ? (
    <PersonLink href={href} person={person} className={cls}>
      {children}
    </PersonLink>
  ) : (
    <Link href={href} className={cls}>
      {children}
    </Link>
  );
}
