import { notFound } from "next/navigation";
import { PageHeader, Stat } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { deskSummary, getBorrower, isBorrower } from "@/server/services/library";
import { LendDesk, ReturnDesk } from "./desk";
import { LibraryNotice, LibraryTabs, first, type SP } from "./parts";
import { Reader } from "./reader";

export async function generateMetadata() {
  return { title: (await getT())("library.title") };
}

/** Library staff get the lending desk; learners and employees get the catalogue and their own loans. */
export default async function LibraryPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}/library`;
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) {
    if (!isBorrower(ctx)) return <LibraryNotice kind="denied" t={t} />;
    return (
      <>
        <PageHeader title={t("library.title")} description={t("library.mine.intro")} />
        <Reader ctx={ctx} base={base} sp={sp} locale={await getLocale()} t={t} />
      </>
    );
  }

  // "Lend" on the holds list opens the desk with the person and copy filled in.
  const personId = first(sp.person);
  const code = first(sp.code).slice(0, 60);
  const borrower = personId
    ? await getBorrower(ctx, personId).catch((e) => {
        if (e instanceof AppError && e.code === "not_found") notFound();
        throw e;
      })
    : null;
  const s = await deskSummary(ctx);
  return (
    <>
      <PageHeader title={t("library.desk.title")} description={t("library.desk.intro")} />
      <LibraryTabs slug={slug} active="desk" mine={isBorrower(ctx)} t={t} />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <LendDesk key={`${personId}:${code}`} slug={slug} initialPerson={borrower?.person ?? null} initialCode={code} />
        <div className="space-y-5">
          <ReturnDesk slug={slug} />
          <div className="grid grid-cols-2 gap-3">
            <Stat label={t("library.desk.onLoan")} value={s.on_loan} href={`${base}/loans?state=open`} />
            <Stat label={t("library.desk.overdue")} value={s.overdue} href={`${base}/loans`} tone={s.overdue ? "warn" : undefined} />
            <Stat label={t("library.desk.ready")} value={s.ready} href={`${base}/holds`} />
            <Stat label={t("library.desk.titles")} value={s.titles} href={`${base}/catalogue`} />
          </div>
        </div>
      </div>
    </>
  );
}
