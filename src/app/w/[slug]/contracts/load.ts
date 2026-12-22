import "server-only";
import { notFound } from "next/navigation";
import type { WorkspaceCtx } from "@/server/access/context";
import { moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { getContract, type ContractView } from "@/server/services/contracts";
import { minorToDecimal } from "@/lib/money";
import type { ContractDefaults } from "./form";
import { hoursText } from "./parts";

/** The contract, or a 404 for anyone who may not see it. */
export async function loadContract(ctx: WorkspaceCtx, id: string): Promise<ContractView> {
  if (!moduleEnabled(ctx, "contracts")) notFound();
  return getContract(ctx, id).catch((e) => {
    if (e instanceof AppError) notFound();
    throw e;
  });
}

export const contractDefaults = (c: ContractView): ContractDefaults => ({
  reference: c.reference,
  jobTitle: c.job_title,
  employmentType: c.employment_type,
  startDate: c.start_date,
  endDate: c.end_date ?? "",
  hoursPerWeek: hoursText(c.hours_per_week) ?? "",
  payBasis: c.pay_basis,
  payAmount: c.pay_amount_minor === null ? "" : minorToDecimal(c.pay_amount_minor, c.currency),
  currency: c.currency,
  terms: c.terms ?? "",
});
