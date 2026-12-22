import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { Alert, Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { addDays } from "@/lib/dates";
import { ContractForm } from "../../form";
import { contractDefaults, loadContract } from "../../load";

export const metadata = { title: "Amend contract" };

export default async function AmendContractPage({ params }: { params: Promise<{ slug: string; contractId: string }> }) {
  const { slug, contractId } = await params;
  const ctx = await getWorkspace(slug);
  const c = await loadContract(ctx, contractId);
  if (c.viewer !== "manager") notFound();
  const back = `/w/${slug}/contracts/${c.id}`;
  if (c.status !== "signed" || c.next_id || c.person_id === ctx.personId) redirect(back);
  const t = await getT();
  const start = c.start_date < ctx.today ? ctx.today : addDays(c.start_date, 1);
  return (
    <>
      <PageHeader title={t("workforce.contracts.amendTitle", { reference: c.reference })} description={c.display_name} back={{ href: back, label: c.reference }} />
      <Alert tone="info" className="mb-4">
        {t("workforce.contracts.amendIntro")}
      </Alert>
      <Card className="p-4 sm:p-6">
        <ContractForm
          slug={slug}
          mode="amend"
          id={c.id}
          requestKey={randomUUID()}
          defaults={{ ...contractDefaults(c), reference: "", startDate: start, endDate: c.end_date && c.end_date >= start ? c.end_date : "" }}
        />
      </Card>
    </>
  );
}
