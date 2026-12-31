import Link from "next/link";
import { BookOpen, Plus, Search, Users } from "lucide-react";
import { Badge, Card, ClassTile, EmptyState, LinkButton, PageHeader, Table, Td, Th, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, campusScope, moduleEnabled } from "@/server/access/context";
import { listPeriods, listSections, onlyTeacherAcademics } from "@/server/services/academics";
import { listCampuses } from "@/server/services/campuses";
import { firstParam, labeler, periodOptions, listName } from "./labels";

export const metadata = { title: "Classes" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ClassesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}`;
  if (!moduleEnabled(ctx, "academics")) {
    return (
      <>
        <PageHeader title={listName(ctx.institution, t, "classes")} />
        <Card>
          <EmptyState icon={BookOpen} title={t("error.moduleDisabled")} />
        </Card>
      </>
    );
  }
  if (!can(ctx, "academics.view")) {
    return (
      <>
        <PageHeader title={listName(ctx.institution, t, "classes")} />
        <Card>
          <EmptyState icon={BookOpen} title={t("academics.noPermission")} body={t("academics.noPermissionBody")} actions={<LinkButton href={`${base}/timetable`} variant="secondary">{t("nav.timetable")}</LinkButton>} />
        </Card>
      </>
    );
  }
  const L = labeler(ctx.institution, t);
  const canManage = can(ctx, "academics.manage");
  const teacherOnly = onlyTeacherAcademics(ctx);
  const filters = { periodId: firstParam(sp.period) || undefined, campusId: firstParam(sp.campus) || undefined, q: firstParam(sp.q)?.trim() || undefined };
  const scope = teacherOnly ? [] : campusScope(ctx, "academics.view");
  const [sections, periods, allCampuses] = await Promise.all([listSections(ctx, filters), listPeriods(ctx), listCampuses(ctx)]);
  const campuses = allCampuses.filter((c) => scope === null || scope.includes(c.id));
  const filtered = !!(filters.periodId || filters.campusId || filters.q);
  const sectionWord = L.label(ctx.institution.type === "school" ? "homeroom" : "section");

  return (
    <>
      <PageHeader
        title={listName(ctx.institution, t, "classes")}
        description={teacherOnly ? t("academics.classes.teacherIntro") : t("academics.classes.intro", { section: sectionWord, course: L.label("course") })}
        actions={
          canManage && (
            <LinkButton href={`${base}/classes/new`}>
              <Plus aria-hidden className="h-4 w-4" />
              {t("academics.classes.new", { section: sectionWord })}
            </LinkButton>
          )
        }
      />

      {!teacherOnly && (
        <form method="get" role="search" aria-label={t("academics.classes.filters")} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end sm:p-4">
          <div>
            <label htmlFor="f-q" className="mb-1 block text-sm font-medium">
              {t("common.search")}
            </label>
            <input id="f-q" name="q" type="search" defaultValue={filters.q ?? ""} placeholder={t("academics.classes.searchPlaceholder")} className={inputClass} />
          </div>
          <div>
            <label htmlFor="f-period" className="mb-1 block text-sm font-medium">
              {L.label("year")} / {L.label("term")}
            </label>
            <select id="f-period" name="period" defaultValue={filters.periodId ?? ""} className={inputClass}>
              <option value="">{t("common.all")}</option>
              {periodOptions(periods, t("academics.periods.closed")).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          {campuses.length > 1 ? (
            <div>
              <label htmlFor="f-campus" className="mb-1 block text-sm font-medium">
                {t("label.campus")}
              </label>
              <select id="f-campus" name="campus" defaultValue={filters.campusId ?? ""} className={inputClass}>
                <option value="">{t("common.all")}</option>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="hidden sm:block" />
          )}
          <div className="flex gap-2">
            <button type="submit" className={buttonClass("secondary")}>
              <Search aria-hidden className="h-4 w-4" />
              {t("common.filter")}
            </button>
            {filtered && (
              <Link href={`${base}/classes`} className={buttonClass("ghost")}>
                {t("common.clearFilters")}
              </Link>
            )}
          </div>
        </form>
      )}

      <Card>
        {sections.length === 0 ? (
          filtered ? (
            <EmptyState icon={Search} title={t("academics.classes.noMatch")} actions={<LinkButton href={`${base}/classes`} variant="secondary">{t("common.clearFilters")}</LinkButton>} />
          ) : teacherOnly ? (
            <EmptyState icon={BookOpen} title={t("academics.classes.teacherEmpty")} body={t("academics.classes.teacherEmptyBody")} actions={<LinkButton href={`${base}/timetable`} variant="secondary">{t("nav.timetable")}</LinkButton>} />
          ) : (
            <EmptyState
              icon={BookOpen}
              title={t("academics.classes.empty", { section: sectionWord })}
              body={canManage ? t("academics.classes.emptyBody") : t("academics.classes.emptyBodyView")}
              actions={canManage && <LinkButton href={`${base}/classes/new`}>{t("academics.classes.new", { section: sectionWord })}</LinkButton>}
            />
          )
        ) : (
          <>
            {/* Phones: stacked list */}
            <ul className="divide-y divide-line md:hidden">
              {sections.map((s) => (
                <li key={s.id}>
                  <Link href={`${base}/classes/${s.id}`} className="block px-4 py-3 hover:bg-surface">
                    <div className="flex items-start justify-between gap-3">
                      <ClassTile name={s.name} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink">{s.name}</p>
                        {s.course_name && <p className="text-sm text-ink-muted">{[s.course_code, s.course_name].filter(Boolean).join(" · ")}</p>}
                      </div>
                      <Badge tone="navy">{L.kind(s.kind)}</Badge>
                    </div>
                    <p className="mt-1 flex flex-wrap gap-x-3 text-sm text-ink-muted">
                      <span className="inline-flex items-center gap-1">
                        <Users aria-hidden className="h-3.5 w-3.5" />
                        {s.capacity ? t("academics.classes.enrolledOf", { n: s.enrolled, cap: s.capacity }) : t("academics.classes.enrolledN", { n: s.enrolled })}
                      </span>
                      <span>{s.teachers.length ? s.teachers.map((x) => x.name).join(", ") : t("academics.classes.noTeacher", { educator: L.label("educator") })}</span>
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table caption={listName(ctx.institution, t, "classes")}>
                <thead>
                  <tr>
                    <Th>{t("common.name")}</Th>
                    <Th>{L.label("course")}</Th>
                    <Th>{L.label("year")}</Th>
                    <Th>{L.label("educator")}</Th>
                    <Th className="text-right">{t("academics.classes.enrolled")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {sections.map((s) => {
                    const full = s.capacity !== null && s.enrolled >= s.capacity;
                    return (
                      <tr key={s.id} className="hover:bg-surface">
                        <Td>
                          <div className="flex items-center gap-3">
                            <ClassTile name={s.name} />
                            <div>
                              <Link href={`${base}/classes/${s.id}`} className="font-medium text-brand-700 hover:underline">
                                {s.name}
                              </Link>
                              <div className="mt-1 flex flex-wrap gap-1">
                                <Badge tone="navy">{L.kind(s.kind)}</Badge>
                                {campuses.length > 1 && <Badge>{s.campus_name}</Badge>}
                              </div>
                            </div>
                          </div>
                        </Td>
                        <Td>
                          {s.course_name ? (
                            <>
                              {s.course_code && <span className="font-mono text-xs text-ink-muted">{s.course_code} </span>}
                              {s.course_name}
                              {L.tpl.usesCredits && s.credits && <p className="text-xs text-ink-muted">{t("academics.courses.creditsN", { n: Number(s.credits) })}</p>}
                            </>
                          ) : (
                            <span className="text-ink-muted">{s.program_name ?? "—"}</span>
                          )}
                        </Td>
                        <Td>{s.period_name ?? <span className="text-ink-muted">—</span>}</Td>
                        <Td>
                          {s.teachers.length ? (
                            s.teachers.map((x) => x.name).join(", ")
                          ) : (
                            <Badge tone="warn">{t("academics.classes.noTeacher", { educator: L.label("educator") })}</Badge>
                          )}
                        </Td>
                        <Td className="text-right tabular-nums">
                          {s.capacity ? `${s.enrolled} / ${s.capacity}` : s.enrolled}
                          {full && (
                            <div className="mt-1">
                              <Badge tone="warn">{t("academics.classes.full")}</Badge>
                            </div>
                          )}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            <p className="border-t border-line px-4 py-2 text-xs text-ink-muted">{t("common.showingCount", { count: sections.length })}</p>
          </>
        )}
      </Card>
    </>
  );
}
