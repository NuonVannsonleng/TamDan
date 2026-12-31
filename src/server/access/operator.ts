// Who may use the platform console. Every service behind it asks here.
import { isDemoSite } from "../demo-site";
import { forbidden } from "../errors";
import type { UserRow } from "../services/accounts";

/** On a real site an operator needs two-step sign-in. The demo's accounts are shared, so nobody can turn it on there. */
export const operatorNeedsTwoStep = (user: UserRow) => process.env.NODE_ENV === "production" && !isDemoSite() && !user.two_step;

export function assertOperator(user: UserRow | null): asserts user is UserRow {
  if (!user?.is_platform_operator) throw forbidden();
  if (operatorNeedsTwoStep(user)) throw forbidden("twoStep.error.needed");
}
