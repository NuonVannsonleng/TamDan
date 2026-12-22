import { notFound } from "next/navigation";
import { BookMarked } from "lucide-react";
import { ActionButton } from "@/components/form";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { isBorrower, listHolds } from "@/server/services/library";
import { fmtDate, fmtDateTime } from "../../attendance/format";
import { Pagination, hrefWith } from "../../students/people-ui";
import { cancelHoldAction } from "../actions";
import { ItemLine, LibraryNotice, LibraryTabs, PillNav, first, pageParam, type SP } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("library.holds.title") };
}

/** Copies set aside to be collected, and the people still waiting for a copy. */
export default async function HoldsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) notFound();
  const base = `/w/${slug}/library/holds`;
  const state = first(sp.state) === "waiting" ? "waiting" : "";
  const list = await listHolds(ctx, { state, page: pageParam(sp.page) });

  return (
    <>
      <PageHeader title={t("library.holds.title")} description={t("library.holds.intro")} />
      <LibraryTabs slug={slug} active="holds" mine={isBorrower(ctx)} t={t} />
      <PillNav
        label={t("library.holds.show")}
        active={state || "ready"}
        items={[
          { key: "ready", href: base, label: t("library.hold.ready") },
          { key: "waiting", href: `${base}?state=waiting`, label: t("library.hold.waiting") },
        ]}
      />
      <Card>
        {list.rows.length === 0 ? (
          <EmptyState icon={BookMarked} title={t(state ? "library.holds.noneWaiting" : "library.holds.noneReady")} body={t("library.holds.noneBody")} />
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((h) => (
              <li key={h.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1 basis-60">
                  <h2 className="break-words font-semibold text-ink">{h.person ? h.person.name : t("library.holds.otherCampus")}</h2>
                  {h.person && <p className="break-words text-sm text-ink-muted">{[h.person.number, h.person.detail].filter(Boolean).join(" · ")}</p>}
                  <div className="mt-2">
                    <ItemLine
                      title={h.title}
                      author={h.author}
                      facts={[
                        h.copy_code,
                        h.campus_name,
                        h.ready_until ? t("library.hold.until", { date: fmtDate(locale, h.ready_until) }) : t("library.holds.since", { date: fmtDateTime(locale, h.requested_at, ctx.institution.timezone) }),
                      ]}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  {h.status === "ready" && h.person && h.copy_code && <LinkButton href={hrefWith(`/w/${slug}/library`, { person: h.person.id, code: h.copy_code })}>{t("library.holds.lend")}</LinkButton>}
                  <ActionButton action={cancelHoldAction} size="md" confirm={t("library.holds.cancelConfirm")} hidden={{ slug, holdId: h.id }}>
                    {t("library.hold.cancel")}
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={list.page} pageSize={list.pageSize} total={list.total} t={t} href={(p) => hrefWith(base, { state, page: p > 1 ? p : "" })} />
      </Card>
    </>
  );
}
