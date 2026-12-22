import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { isBorrower } from "@/server/services/library";
import { LibraryNotice, LibraryTabs, type SP } from "../parts";
import { Reader } from "../reader";

export async function generateMetadata() {
  return { title: (await getT())("library.tabs.mine") };
}

/** Library staff who borrow too see their own loans here, like any other reader. */
export default async function MyLibraryPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SP }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!isBorrower(ctx)) notFound();
  return (
    <>
      <PageHeader title={t("library.tabs.mine")} description={t("library.mine.intro")} />
      {can(ctx, "library.manage") && <LibraryTabs slug={slug} active="mine" mine t={t} />}
      <Reader ctx={ctx} base={`/w/${slug}/library/mine`} sp={await searchParams} locale={await getLocale()} t={t} />
    </>
  );
}
