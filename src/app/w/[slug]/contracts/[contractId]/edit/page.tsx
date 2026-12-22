import { notFound, redirect } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { ContractForm } from "../../form";
import { contractDefaults, loadContract } from "../../load";

export const metadata = { title: "Edit contract" };

export default async function EditContractPage({ params }: { params: Promise<{ slug: string; contractId: string }> }) {
  const { slug, contractId } = await params;
  const ctx = await getWorkspace(slug);
  const c = await loadContract(ctx, contractId);
  if (c.viewer !== "manager") notFound();
  const back = `/w/${slug}/contracts/${c.id}`;
  // Signed terms are fixed; the contract page offers an amendment instead.
  if (c.status !== "draft" || c.person_id === ctx.personId) redirect(back);
  const t = await getT();
  return (
    <>
      <PageHeader title={t("workforce.contracts.editTitle", { reference: c.reference })} description={c.display_name} back={{ href: back, label: c.reference }} />
      <Card className="p-4 sm:p-6">
        <ContractForm slug={slug} mode="edit" id={c.id} version={c.version} defaults={contractDefaults(c)} />
      </Card>
    </>
  );
}
