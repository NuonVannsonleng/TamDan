import Link from "next/link";
import { ArrowRight, CheckCircle2, Circle, Lock, PartyPopper, Upload, UserPlus } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Stat, cx } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, type WorkspaceCtx } from "@/server/access/context";
import { setupChecklist, type SetupChecklist } from "@/server/services/institutions";
import { listPeriods, listSections } from "@/server/services/academics";
import { listInvitations } from "@/server/services/invitations";
import { listStudents } from "@/server/services/students";
import { listEmployees } from "@/server/services/employees";
import { listCampuses } from "@/server/services/campuses";
import { ROLES, canGrantRole } from "@/lib/permissions";
import { TEMPLATES } from "@/lib/templates";
import { intlLocale, type TFn } from "@/lib/i18n";
import { addDays } from "@/lib/dates";
import { InviteForm } from "../settings/client";
import { PeriodForm, type PeriodDefaults } from "../calendar/client";
import { SectionForm } from "../classes/section-form";
import { sectionFormProps } from "../classes/form-data";
import { fmtDate, firstParam, labeler, periodTree } from "../classes/labels";
import { StructureForm } from "./client";
import { finishSetupAction, markStepAction, savePeriodAction } from "./actions";

export const metadata = { title: "Setup" };

type SP = Promise<Record<string, string | string[] | undefined>>;

const STEP_KEYS = ["s1", "s2", "s3", "s4", "s5", "s6"] as const;

export default async function SetupPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}`;
  if (!can(ctx, "institution.manage")) {
    return (
      <>
        <PageHeader title={t("setup.title", { institution: ctx.institution.name })} />
        <Card>
          <EmptyState icon={Lock} title={t("academics.setup.ownerOnly")} body={t("academics.setup.ownerOnlyBody")} actions={<LinkButton href={base} variant="secondary">{t("nav.today")}</LinkButton>} />
        </Card>
      </>
    );
  }
  const raw = Number(firstParam(sp.step));
  const step = Number.isInteger(raw) && raw >= 2 && raw <= 6 ? raw : 6;
  const check = await setupChecklist(ctx);
  const doneByStep = [true, check.structure, check.calendar, check.classes, check.people || check.invited, !!ctx.institution.setup_completed_at];
  const hrefFor = (n: number) => (n === 1 ? `${base}/settings` : `${base}/setup?step=${n}`);

  return (
    <>
      <PageHeader title={t("setup.title", { institution: ctx.institution.name })} description={t("create.intro")} />
      <nav aria-label={t("academics.setup.stepsNav")} className="mb-5">
        <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {STEP_KEYS.map((k, i) => {
            const n = i + 1;
            const current = n === step;
            const done = doneByStep[i];
            return (
              <li key={k}>
                <Link
                  href={hrefFor(n)}
                  aria-current={current ? "step" : undefined}
                  className={cx(
                    "flex min-h-11 items-center gap-2 rounded-lg border px-2 py-2 text-xs sm:text-sm",
                    current ? "border-teal-700 bg-teal-50 font-semibold text-teal-800" : "border-line bg-white text-ink hover:border-teal-600",
                  )}
                >
                  {done ? <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-ok" /> : <Circle aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />}
                  <span className="min-w-0">
                    <span className="block text-[11px] font-normal text-ink-muted">{n}</span>
                    <span className="block truncate">{t(`setup.${k}`)}</span>
                  </span>
                  <span className="sr-only">{done ? t("academics.setup.stepDone") : t("academics.setup.stepTodo")}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
      <p className="mb-2 text-sm font-medium text-teal-700">{t("setup.step", { n: step })}</p>
      {step === 2 && <Step2 ctx={ctx} t={t} />}
      {step === 3 && <Step3 ctx={ctx} t={t} />}
      {step === 4 && <Step4 ctx={ctx} t={t} />}
      {step === 5 && <Step5 ctx={ctx} t={t} />}
      {step === 6 && <Step6 ctx={ctx} t={t} check={check} />}
    </>
  );
}

function StepNav({ slug, prev, next, nextLabel, t }: { slug: string; prev?: number; next?: number; nextLabel?: string; t: TFn }) {
  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
      {prev ? (
        <LinkButton href={`/w/${slug}/setup?step=${prev}`} variant="ghost">
          ← {t("common.back")}
        </LinkButton>
      ) : (
        <span />
      )}
      {next && (
        <LinkButton href={`/w/${slug}/setup?step=${next}`} variant="secondary">
          {nextLabel ?? t("common.skip")}
          <ArrowRight aria-hidden className="h-4 w-4" />
        </LinkButton>
      )}
    </div>
  );
}

// ───────── Step 2: structure ─────────
async function Step2({ ctx, t }: { ctx: WorkspaceCtx; t: TFn }) {
  const inst = ctx.institution;
  const tpl = TEMPLATES[inst.type] ?? TEMPLATES.custom;
  const L = labeler(inst, t);
  return (
    <>
      <Card className="mb-5">
        <CardHeader title={t("setup.s2")} description={t("setup.s2d")} />
        <div className="space-y-4 p-4 sm:p-5">
          <div>
            <h3 className="mb-2 text-sm font-semibold">
              {t("setup.structurePreview")} <span className="font-normal text-ink-muted">· {t(`type.${inst.type}`)}</span>
            </h3>
            <ol className="flex flex-wrap items-center gap-2" aria-label={t("setup.structurePreview")}>
              {tpl.structure.map((k, i) => (
                <li key={k} className="flex items-center gap-2">
                  <Badge tone="teal">{t(k)}</Badge>
                  {i < tpl.structure.length - 1 && <ArrowRight aria-hidden className="h-3.5 w-3.5 text-ink-muted" />}
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold">{t("setup.enrollmentBehavior")}</h3>
            <p className="text-sm text-ink-muted">{t(tpl.enrollmentNote)}</p>
          </div>
          <Alert tone="info">{t("academics.setup.labelsDisplayOnly", { section: L.label("section"), example: t("label.level") })}</Alert>
        </div>
      </Card>
      <Card>
        <div className="p-4 sm:p-5">
          <StructureForm
            slug={inst.slug}
            labels={inst.labels as Record<string, string>}
            defaults={tpl.labels}
            modules={inst.modules as Record<string, boolean>}
            workingDays={inst.working_days?.length ? inst.working_days : [1, 2, 3, 4, 5]}
          />
        </div>
      </Card>
      <StepNav slug={inst.slug} next={3} t={t} />
    </>
  );
}

// ───────── Step 3: calendar ─────────
function periodDefaults(ctx: WorkspaceCtx, t: TFn, locale: string, existing: number): PeriodDefaults {
  const type = ctx.institution.type;
  const [y, m] = ctx.today.split("-").map(Number);
  if (type === "vocational" || type === "language") {
    // Rolling intakes: start on the 1st of next month; vocational 6 months, language 3 months.
    const start = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
    const months = type === "vocational" ? 6 : 3;
    const [sy, sm] = start.split("-").map(Number);
    const endMonth = sm + months;
    const end = addDays(`${sy + Math.floor((endMonth - 1) / 12)}-${String(((endMonth - 1) % 12) + 1).padStart(2, "0")}-01`, -1);
    return {
      name: t("academics.setup.intakeName", { month: fmtDate(start, locale, { month: "long", year: "numeric" }) }),
      kind: "intake",
      startDate: start,
      endDate: end,
      split: false,
      termCount: 2,
      subKind: "term",
    };
  }
  const startYear = (m >= 8 ? y : y - 1) + existing;
  return {
    name: `${startYear}–${startYear + 1}`,
    kind: "year",
    startDate: `${startYear}-09-01`,
    endDate: `${startYear + 1}-07-31`,
    split: true,
    termCount: type === "university" ? 2 : 3,
    subKind: type === "university" ? "semester" : "term",
  };
}

async function Step3({ ctx, t }: { ctx: WorkspaceCtx; t: TFn }) {
  const locale = intlLocale(await getLocale());
  const slug = ctx.institution.slug;
  const tpl = TEMPLATES[ctx.institution.type] ?? TEMPLATES.custom;
  const L = labeler(ctx.institution, t);
  const periods = await listPeriods(ctx);
  const tree = periodTree(periods);
  const intakeBased = tpl.topPeriodKind === "intake";
  const defaults = periodDefaults(ctx, t, locale, intakeBased ? 0 : tree.length);
  const subLabels = {
    term: tpl.subPeriodKind === "term" ? L.label("term") : t("label.term"),
    semester: tpl.subPeriodKind === "semester" ? L.label("term") : t("label.semester"),
  };
  const form = (
    <PeriodForm
      slug={slug}
      action={savePeriodAction}
      defaults={defaults}
      kindOptions={[
        { value: "year", label: t("label.academicYear") },
        { value: "intake", label: t("label.intake") },
      ]}
      subLabels={subLabels}
      workingDays={ctx.institution.working_days?.length ? ctx.institution.working_days : [1, 2, 3, 4, 5]}
      submitLabel={tree.length ? t("academics.setup.addPeriod", { period: L.label("year") }) : t("academics.setup.savePeriod")}
      resetOnSuccess={false}
    />
  );
  return (
    <>
      <Card className="mb-5">
        <CardHeader title={t("setup.s3")} description={intakeBased ? t("academics.setup.s3Intake") : t("academics.setup.s3Year")} />
        {tree.length > 0 && (
          <div className="border-b border-line p-4 sm:p-5">
            <h3 className="mb-2 text-sm font-semibold">{t("academics.setup.periodsSoFar")}</h3>
            <ul className="space-y-2">
              {tree.map(({ period: p, children }) => (
                <li key={p.id}>
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <CheckCircle2 aria-hidden className="h-4 w-4 text-ok" />
                    {p.name}
                    <span className="text-sm font-normal text-ink-muted">
                      {fmtDate(p.start_date, locale)} – {fmtDate(p.end_date, locale)}
                    </span>
                  </p>
                  {children.length > 0 && (
                    <ul className="ml-6 mt-1 space-y-0.5 text-sm text-ink-muted">
                      {children.map((c) => (
                        <li key={c.id}>
                          {c.name}: {fmtDate(c.start_date, locale)} – {fmtDate(c.end_date, locale)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-ink-muted">{t("academics.setup.moreLater")}</p>
          </div>
        )}
        <div className="p-4 sm:p-5">
          {tree.length > 0 ? (
            <details>
              <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-teal-700">
                {intakeBased ? t("academics.setup.addIntake") : t("academics.setup.addPeriod", { period: L.label("year") })}
              </summary>
              <div className="mt-3">{form}</div>
            </details>
          ) : (
            form
          )}
        </div>
      </Card>
      {tree.length > 0 && (
        <div className="flex justify-end">
          <LinkButton href={`/w/${slug}/setup?step=4`}>
            {t("common.continue")}
            <ArrowRight aria-hidden className="h-4 w-4" />
          </LinkButton>
        </div>
      )}
      <StepNav slug={slug} prev={2} next={tree.length ? undefined : 4} t={t} />
    </>
  );
}

// ───────── Step 4: first class ─────────
async function Step4({ ctx, t }: { ctx: WorkspaceCtx; t: TFn }) {
  const slug = ctx.institution.slug;
  const [props, sections] = await Promise.all([sectionFormProps(ctx, t, "setup"), listSections(ctx)]);
  return (
    <>
      <Card className="mb-5">
        <CardHeader title={t("setup.s4")} description={t("setup.classesIntro")} />
        {sections.length > 0 && (
          <div className="border-b border-line p-4 sm:p-5">
            <h3 className="mb-2 text-sm font-semibold">{t("academics.setup.classesSoFar", { section: props.labels.section })}</h3>
            <ul className="space-y-1.5">
              {sections.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <CheckCircle2 aria-hidden className="h-4 w-4 text-ok" />
                  <Link href={`/w/${slug}/classes/${s.id}`} className="font-medium text-teal-700 hover:underline">
                    {s.name}
                  </Link>
                  {s.teachers.length ? (
                    <span className="text-ink-muted">{s.teachers.map((x) => x.name).join(", ")}</span>
                  ) : (
                    <Badge tone="warn">{t("academics.classes.noTeacher", { educator: props.labels.educator })}</Badge>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="p-4 sm:p-5">
          {props.periods.length === 0 && (
            <Alert tone="warning" className="mb-4">
              {t("academics.setup.noPeriodYet")}{" "}
              <Link href={`/w/${slug}/setup?step=3`} className="font-medium underline">
                {t("setup.s3")}
              </Link>
            </Alert>
          )}
          {sections.length > 0 ? (
            <details>
              <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-teal-700">{t("academics.setup.addAnother", { section: props.labels.section })}</summary>
              <div className="mt-3">
                <SectionForm {...props} />
              </div>
            </details>
          ) : (
            <SectionForm {...props} />
          )}
        </div>
      </Card>
      {sections.length > 0 && (
        <div className="flex justify-end">
          <LinkButton href={`/w/${slug}/setup?step=5`}>
            {t("common.continue")}
            <ArrowRight aria-hidden className="h-4 w-4" />
          </LinkButton>
        </div>
      )}
      <StepNav slug={slug} prev={3} next={sections.length ? undefined : 5} t={t} />
    </>
  );
}

// ───────── Step 5: people ─────────
async function count<T>(allowed: boolean, fn: () => Promise<T>, pick: (r: T) => number): Promise<number | null> {
  if (!allowed) return null;
  try {
    return pick(await fn());
  } catch {
    return null;
  }
}

async function Step5({ ctx, t }: { ctx: WorkspaceCtx; t: TFn }) {
  const slug = ctx.institution.slug;
  const base = `/w/${slug}`;
  const L = labeler(ctx.institution, t);
  const canInvite = can(ctx, "invitations.manage");
  const [invites, students, employees, campuses] = await Promise.all([
    count(canInvite, () => listInvitations(ctx), (r) => r.filter((i) => i.status === "pending" || i.status === "accepted").length),
    count(can(ctx, "students.view"), () => listStudents(ctx, { status: "active", pageSize: 5 }), (r) => r.total),
    count(can(ctx, "employees.view"), () => listEmployees(ctx, { pageSize: 5 }), (r) => (r as { total: number }).total),
    listCampuses(ctx),
  ]);
  const grantable = ROLES.filter((r) => r !== "finance_officer" && r !== "student" && r !== "guardian" && canGrantRole({ roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) }, r, null));
  // Staff records created in step 4 (or earlier) have no account yet. Inviting them from here binds
  // the invitation to their record, so the teacher sees their assigned classes after accepting.
  // Membership is never inferred from a matching email address.
  const noAccount =
    canInvite && can(ctx, "employees.view")
      ? (await listEmployees(ctx, { status: "active", pageSize: 50 }).catch(() => ({ rows: [] }))).rows.filter((e) => e.account_status !== "active")
      : [];
  const staffRole = (educator: boolean) => (educator && grantable.includes("teacher") ? "teacher" : grantable.includes("staff") ? "staff" : grantable[0]);
  return (
    <>
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {invites !== null && <Stat label={t("academics.setup.invitesCount")} value={invites} href={`${base}/settings/invitations`} />}
        {employees !== null && <Stat label={t("academics.setup.employeesCount")} value={employees} href={`${base}/employees`} />}
        {students !== null && <Stat label={t("academics.setup.studentsCount", { student: L.label("student") })} value={students} href={`${base}/students`} />}
      </div>
      {noAccount.length > 0 && (
        <Card className="mb-5">
          <CardHeader title={t("academics.setup.staffNoAccountTitle")} description={t("academics.setup.staffNoAccountBody")} />
          <ul className="divide-y divide-line">
            {noAccount.map((e) => (
              <li key={e.person_id} className="p-4 sm:px-5">
                <details>
                  <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium text-ink">{e.display_name}</span>
                    <span className="text-sm text-ink-muted">{e.job_title || e.employee_number}</span>
                    {e.account_status === "invited" ? (
                      <Badge tone="warn">{t("academics.setup.staffInvited")}</Badge>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-sm font-medium text-teal-700">
                        <UserPlus aria-hidden className="h-4 w-4" />
                        {t("academics.setup.staffInvite")}
                      </span>
                    )}
                  </summary>
                  <div className="mt-3">
                    <InviteForm slug={slug} roles={grantable} campuses={campuses} defaultRole={staffRole(e.is_educator)} personId={e.person_id} defaultEmail={e.email ?? ""} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card className="mb-5">
        <CardHeader title={t("academics.setup.inviteTitle")} description={t("setup.peopleIntro")} />
        <div className="p-4 sm:p-5">
          {canInvite ? (
            <InviteForm slug={slug} roles={grantable} campuses={campuses} defaultRole={grantable.includes("teacher") ? "teacher" : grantable[0]} />
          ) : (
            <p className="text-sm text-ink-muted">{t("error.forbidden")}</p>
          )}
        </div>
      </Card>
      {can(ctx, "students.create") && (
        <Card className="mb-5">
          <CardHeader title={t("academics.setup.studentsTitle", { student: L.label("student") })} description={t("academics.setup.studentsBody")} />
          <div className="flex flex-wrap gap-2 p-4 sm:p-5">
            <LinkButton href={`${base}/students/new`}>
              <UserPlus aria-hidden className="h-4 w-4" />
              {t("academics.setup.addStudent", { student: L.label("student") })}
            </LinkButton>
            {can(ctx, "students.import") && (
              <LinkButton href={`${base}/students/import`} variant="secondary">
                <Upload aria-hidden className="h-4 w-4" />
                {t("academics.setup.importCsv")}
              </LinkButton>
            )}
          </div>
        </Card>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LinkButton href={`${base}/setup?step=4`} variant="ghost">
          ← {t("common.back")}
        </LinkButton>
        <ActionButton action={markStepAction} hidden={{ slug, step: "people" }} variant="primary" size="md" redirectTo={`${base}/setup?step=6`}>
          {t("common.continue")}
        </ActionButton>
      </div>
    </>
  );
}

// ───────── Step 6: checklist ─────────
async function Step6({ ctx, t, check }: { ctx: WorkspaceCtx; t: TFn; check: SetupChecklist }) {
  const slug = ctx.institution.slug;
  const base = `/w/${slug}`;
  const items: { key: keyof SetupChecklist; label: string; href: string; required: boolean }[] = [
    { key: "details", label: t("setup.checkDetails"), href: `${base}/settings`, required: true },
    { key: "structure", label: t("setup.checkStructure"), href: `${base}/setup?step=2`, required: true },
    { key: "calendar", label: t("setup.checkCalendar"), href: `${base}/setup?step=3`, required: true },
    { key: "classes", label: t("setup.checkClasses"), href: `${base}/setup?step=4`, required: true },
    { key: "educator", label: t("setup.checkEducator"), href: `${base}/classes`, required: false },
    { key: "invited", label: t("setup.checkInvited"), href: `${base}/setup?step=5`, required: false },
    { key: "people", label: t("setup.checkPeople"), href: `${base}/setup?step=5`, required: false },
  ];
  const done = items.filter((i) => check[i.key]).length;
  const percent = Math.round((done / items.length) * 100);
  const ready = items.filter((i) => i.required).every((i) => check[i.key]);
  const finished = !!ctx.institution.setup_completed_at;
  const dest = can(ctx, "dashboard.view") ? `${base}/dashboard` : base;
  return (
    <Card>
      <CardHeader title={t("setup.s6")} description={t("setup.progress", { done, total: items.length })} />
      <div className="p-4 sm:p-5">
        <div className="mb-4">
          <div className="mb-1 flex justify-between text-sm">
            <span className="font-medium">{t("setup.banner", { percent })}</span>
          </div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t("setup.banner", { percent })} className="h-2.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-teal-700" style={{ width: `${percent}%` }} />
          </div>
        </div>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {items.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span className="flex items-center gap-2 text-sm">
                {check[i.key] ? <CheckCircle2 aria-hidden className="h-5 w-5 text-ok" /> : <Circle aria-hidden className="h-5 w-5 text-ink-muted" />}
                <span className={check[i.key] ? "" : "font-medium"}>{i.label}</span>
                <span className="sr-only">{check[i.key] ? t("academics.setup.stepDone") : t("academics.setup.stepTodo")}</span>
                {!i.required && !check[i.key] && <Badge>{t("academics.setup.recommended")}</Badge>}
              </span>
              {!check[i.key] && (
                <Link href={i.href} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-teal-700 hover:underline">
                  {t("setup.doIt")}
                  <ArrowRight aria-hidden className="h-4 w-4" />
                </Link>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-5">
          {finished ? (
            <Alert tone="success" title={t("setup.finished")}>
              <LinkButton href={dest} size="sm" className="mt-2">
                <PartyPopper aria-hidden className="h-4 w-4" />
                {t("setup.goDashboard")}
              </LinkButton>
            </Alert>
          ) : ready ? (
            <div className="space-y-2">
              {done < items.length && <p className="text-sm text-ink-muted">{t("academics.setup.finishEarly")}</p>}
              <ActionButton action={finishSetupAction} hidden={{ slug }} variant="primary" size="md" redirectTo={dest}>
                {t("setup.finish")}
              </ActionButton>
            </div>
          ) : (
            <p className="text-sm text-ink-muted">{t("academics.setup.notReady")}</p>
          )}
        </div>
      </div>
    </Card>
  );
}
