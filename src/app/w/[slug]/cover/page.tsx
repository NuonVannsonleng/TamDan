import { notFound } from "next/navigation";
import { CalendarCheck, UserRoundCheck } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { ActionButton, inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { COVER_RANGES, listCoverSessions, type AwaySession } from "@/server/services/cover";
import { listCampuses } from "@/server/services/campuses";
import { firstParam } from "../classes/labels";
import { LeaveModuleOff, LeaveTabs, uncoveredText } from "../leave/parts";
import { cancelCoverAction } from "./actions";
import { CoverSessionRow } from "./session-row";

export async function generateMetadata() {
  return { title: (await getT())("leave.cover.title") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Classes whose teacher is away, those without a substitute first. Never says why someone is away. */
export default async function CoverPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  const base = `/w/${slug}/cover`;
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.cover.title")} t={t} />;
  if (!can(ctx, "cover.manage")) notFound();

  const days = COVER_RANGES.find((d) => String(d) === firstParam(sp.days)) ?? 28;
  const stateParam = firstParam(sp.state);
  const state = stateParam === "uncovered" || stateParam === "covered" ? stateParam : undefined;
  const campuses = (await listCampuses(ctx)).filter((c) => inCampusScope(ctx, "cover.manage", c.id));
  const campusId = campuses.find((c) => c.id === firstParam(sp.campus))?.id;
  const list = await listCoverSessions(ctx, { days, state, campusId });
  const open = list.rows.filter((r) => r.needs_cover);
  const rest = list.rows.filter((r) => !r.needs_cover);

  const actions = (s: AwaySession) => (
    <>
      {s.can_assign && (
        <LinkButton href={`${base}/${s.session_id}?teacher=${s.absent_person_id}`} variant={s.cover ? "secondary" : "primary"} className="w-full sm:w-auto">
          {t(s.cover ? "leave.cover.change" : "leave.cover.arrange")}
        </LinkButton>
      )}
      {s.cover && s.can_assign && (
        <ActionButton action={cancelCoverAction} variant="ghost" size="md" confirm={t("leave.cover.cancelConfirm")} hidden={{ slug, coverId: s.cover.id }}>
          {t("leave.cover.cancel")}
        </ActionButton>
      )}
    </>
  );
  const rows = (list: AwaySession[]) => (
    <ul className="divide-y divide-line">
      {list.map((s) => (
        <CoverSessionRow key={`${s.session_id}-${s.absent_person_id}`} s={s} t={t} locale={locale} actions={s.can_assign ? actions(s) : undefined} />
      ))}
    </ul>
  );

  return (
    <>
      <PageHeader title={t("leave.cover.title")} description={t("leave.cover.intro")} />
      <LeaveTabs ctx={ctx} active="cover" t={t} />
      <form method="get" action={base} className="mb-4 grid gap-3 rounded-2xl border border-line bg-card card-shadow p-3 sm:flex sm:flex-wrap sm:items-end">
        <div>
          <label htmlFor="cv-days" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.cover.range")}
          </label>
          <select id="cv-days" name="days" defaultValue={String(days)} className={inputClass}>
            {COVER_RANGES.map((d) => (
              <option key={d} value={d}>
                {t("leave.cover.nextDays", { n: d })}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="cv-state" className="mb-1 block text-sm font-medium text-ink">
            {t("leave.cover.state")}
          </label>
          <select id="cv-state" name="state" defaultValue={state ?? ""} className={inputClass}>
            <option value="">{t("leave.cover.stateAll")}</option>
            <option value="uncovered">{t("leave.cover.stateUncovered")}</option>
            <option value="covered">{t("leave.cover.stateCovered")}</option>
          </select>
        </div>
        {campuses.length > 1 && (
          <div>
            <label htmlFor="cv-campus" className="mb-1 block text-sm font-medium text-ink">
              {t("label.campus")}
            </label>
            <select id="cv-campus" name="campus" defaultValue={campusId ?? ""} className={inputClass}>
              <option value="">{t("common.all")}</option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <button type="submit" className={buttonClass("secondary")}>
          {t("common.filter")}
        </button>
      </form>

      <div className="space-y-4">
        {list.continues && <Alert tone="info">{t("leave.cover.continues")}</Alert>}
        {list.rows.length === 0 ? (
          <Card>
            <EmptyState icon={CalendarCheck} title={t(state || campusId ? "leave.cover.noneFiltered" : "leave.cover.none")} body={state || campusId ? undefined : t("leave.cover.noneBody")} />
          </Card>
        ) : (
          <>
            {state !== "covered" && (
              <Card>
                <CardHeader title={t("leave.cover.needs")} description={open.length ? uncoveredText(t, list.uncovered) : undefined} />
                {open.length ? rows(open) : <EmptyState icon={UserRoundCheck} title={t("leave.cover.allCovered")} />}
              </Card>
            )}
            {rest.length > 0 && (
              <Card>
                <CardHeader title={t("leave.cover.arranged")} />
                {rows(rest)}
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}
