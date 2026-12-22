import { randomUUID } from "node:crypto";
import { Card, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { addDays } from "@/lib/dates";
import { NewRunForm } from "../client";
import { payrollGate, ReviewNotice } from "../parts";

export const metadata = { title: "New payroll run" };

export default async function NewRunPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const denied = payrollGate(ctx, t);
  if (denied) return denied;
  const from = `${ctx.today.slice(0, 7)}-01`;
  const to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  return (
    <>
      <PageHeader title={t("workforce.payroll.new")} description={t("workforce.payroll.newIntro")} back={{ href: `/w/${slug}/payroll`, label: t("workforce.payroll.title") }} />
      <ReviewNotice t={t} />
      <Card className="p-4 sm:p-6">
        <NewRunForm slug={slug} requestKey={randomUUID()} from={from} to={to} currency={ctx.institution.currency} />
      </Card>
    </>
  );
}
