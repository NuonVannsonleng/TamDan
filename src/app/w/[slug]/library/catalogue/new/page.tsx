import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/form";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { listTitles } from "@/server/services/library";
import { createTitleAction } from "../../actions";
import { LibraryNotice } from "../../parts";
import { TitleFields } from "../title-fields";

export async function generateMetadata() {
  return { title: (await getT())("library.catalogue.add") };
}

export default async function NewTitlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) notFound();
  const { categories } = await listTitles(ctx);
  const base = `/w/${slug}/library/catalogue`;
  // Becomes the title's id: sending this form twice adds one title.
  const id = randomUUID();
  return (
    <>
      <PageHeader title={t("library.catalogue.add")} description={t("library.catalogue.addIntro")} back={{ href: base, label: t("library.catalogue.title") }} />
      <Card className="max-w-3xl p-4 sm:p-5">
        <ActionForm action={createTitleAction} redirectTo={`${base}/${id}`} className="space-y-5">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="requestKey" value={id} />
          <TitleFields categories={categories} t={t} />
          <SubmitButton>{t("library.catalogue.saveNew")}</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
