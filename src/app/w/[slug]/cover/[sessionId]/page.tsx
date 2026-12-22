import { notFound } from "next/navigation";
import { UserRoundX } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { COVER_GRACE_DAYS, getCoverOptions, type CoverReason } from "@/server/services/cover";
import { hhmm } from "@/lib/dates";
import type { TFn } from "@/lib/i18n";
import { firstParam } from "../../classes/labels";
import { LeaveModuleOff } from "../../leave/parts";
import { AssignCoverForm } from "../assign-form";
import { CoverSessionRow } from "../session-row";

export async function generateMetadata() {
  return { title: (await getT())("leave.cover.assignTitle") };
}

type SP = Promise<Record<string, string | string[] | undefined>>;

const reasonText = (t: TFn, r: CoverReason) =>
  r.kind === "away" ? t("leave.cover.reason.away") : t(`leave.cover.reason.${r.kind}${r.section ? "" : "Other"}`, { section: r.section, start: hhmm(r.start), end: hhmm(r.end) });

export default async function AssignCoverPage({ params, searchParams }: { params: Promise<{ slug: string; sessionId: string }>; searchParams: SP }) {
  const { slug, sessionId } = await params;
  const teacher = firstParam((await searchParams).teacher) ?? "";
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "leave")) return <LeaveModuleOff title={t("leave.cover.assignTitle")} t={t} />;
  if (!can(ctx, "cover.manage")) notFound();
  let o: Awaited<ReturnType<typeof getCoverOptions>>;
  try {
    o = await getCoverOptions(ctx, sessionId, teacher);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const { session: s, available, unavailable } = o;

  return (
    <>
      <PageHeader back={{ href: `/w/${slug}/cover`, label: t("leave.cover.title") }} title={t("leave.cover.assignTitle")} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={t("leave.cover.away", { name: s.absent_name })} />
          <ul>
            <CoverSessionRow s={s} t={t} locale={locale} />
          </ul>
          <p className="border-t border-line px-4 py-3 text-sm text-ink-muted sm:px-5">{t("leave.cover.accessInfo", { n: COVER_GRACE_DAYS })}</p>
        </Card>
        <Card>
          <CardHeader title={t("leave.cover.assignTitle")} />
          {!s.can_assign ? (
            <div className="p-4 sm:p-5">
              <Alert tone="info">{t("leave.cover.closed")}</Alert>
            </div>
          ) : available.length === 0 ? (
            <EmptyState icon={UserRoundX} title={t("leave.cover.noneAvailable")} body={t("leave.cover.noneAvailableBody")} />
          ) : (
            <div className="p-4 sm:p-5">
              <AssignCoverForm
                slug={slug}
                sessionId={s.session_id}
                absentPersonId={s.absent_person_id}
                current={s.cover ? { id: s.cover.id, personId: s.cover.person_id } : null}
                note={s.cover?.note ?? null}
                choices={available.map((c) => ({ id: c.person_id, name: c.name, jobTitle: c.job_title, access: c.register_access, teachesThis: c.teaches_this }))}
              />
            </div>
          )}
        </Card>
        {s.can_assign && unavailable.length > 0 && (
          <Card className="lg:col-start-2">
            <CardHeader title={t("leave.cover.unavailable")} />
            <ul className="divide-y divide-line">
              {unavailable.map((c) => (
                <li key={c.person_id} className="px-4 py-3 text-sm sm:px-5">
                  <p className="font-medium break-words text-ink">{c.name}</p>
                  <p className="break-words text-ink-muted">{c.reasons.map((r) => reasonText(t, r)).join(" · ")}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
