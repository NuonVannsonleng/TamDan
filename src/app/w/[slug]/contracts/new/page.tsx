import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { contractEmployees } from "@/server/services/contracts";
import { ContractForm } from "../form";

export const metadata = { title: "New contract" };

export default async function NewContractPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ person?: string | string[] }> }) {
  const { slug } = await params;
  const { person } = await searchParams;
  const ctx = await getWorkspace(slug);
  if (!moduleEnabled(ctx, "contracts") || !can(ctx, "contracts.manage")) notFound();
  const t = await getT();
  const people = await contractEmployees(ctx);
  return (
    <>
      <PageHeader title={t("workforce.contracts.new")} description={t("workforce.contracts.newIntro")} back={{ href: `/w/${slug}/contracts`, label: t("workforce.contracts.title") }} />
      <Card className="p-4 sm:p-6">
        <ContractForm
          slug={slug}
          mode="create"
          requestKey={randomUUID()}
          personId={people.find((p) => p.person_id === person)?.person_id}
          employees={people.map((p) => ({ personId: p.person_id, label: `${p.display_name} (${p.employee_number})`, jobTitle: p.job_title, employmentType: p.employment_type, startDate: p.start_date }))}
          defaults={{ reference: "", jobTitle: "", employmentType: "full_time", startDate: ctx.today, endDate: "", hoursPerWeek: "", payBasis: "monthly", payAmount: "", currency: ctx.institution.currency, terms: "" }}
        />
      </Card>
    </>
  );
}
