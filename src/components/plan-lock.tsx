"use client";
// What the institution's TamDan plan means for the current page: a banner that says why something
// can't be changed, and a lock that the form kit uses to disable its buttons. The database refuses
// the change either way (migration 0008); this only saves people from trying.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";
import { Clock3, Lock } from "lucide-react";
import { planIncludes, type ModuleKey } from "@/lib/templates";
import { useT } from "./i18n";
import { cx } from "./ui";

export interface PlanLockState {
  base: string;
  readOnly: boolean;
  modules: string[] | null;
  /** Set for the owner only: other people don't see trial and payment dates. */
  owner: { kind: "trial" | "grace"; date: string } | null;
  isOwner: boolean;
}
const Ctx = createContext<PlanLockState | null>(null);

const MODULE_OF_PATH: Record<string, ModuleKey> = {
  gradebook: "gradebook",
  "my-results": "gradebook",
  assignments: "assignments",
  progression: "progression",
  registration: "registration",
  competencies: "competencies",
  admissions: "admissions",
  leave: "leave",
  cover: "leave",
  "staff-attendance": "staffAttendance",
  contracts: "contracts",
  payroll: "payroll",
  finance: "fees",
  fees: "fees",
  library: "library",
  inventory: "inventory",
  transport: "transport",
  dormitories: "dormitories",
  events: "events",
  certificates: "certificates",
  help: "help",
  messages: "messaging",
  integrations: "integrations",
};
/** Pages that keep working in a read-only workspace: they change nothing in the school's records. */
const ALWAYS_OPEN = ["subscription", "inbox", "notifications"];

function usePlanLock(): { reason: "read_only" | "module" | null; state: PlanLockState | null; path: string } {
  const s = useContext(Ctx);
  const pathname = usePathname();
  const path = s ? (pathname.slice(s.base.length + 1).split("/")[0] ?? "") : "";
  if (!s || ALWAYS_OPEN.includes(path)) return { reason: null, state: s, path };
  if (s.readOnly) return { reason: "read_only", state: s, path };
  const m = MODULE_OF_PATH[path];
  return { reason: m && !planIncludes(s.modules, m) ? "module" : null, state: s, path };
}
/** True when forms on this page can't be saved because of the plan. */
export const useWriteLocked = () => usePlanLock().reason !== null;

export function PlanLock({ state, children }: { state: PlanLockState; children: ReactNode }) {
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

export function PlanBanner() {
  const t = useT();
  const { reason, state, path } = usePlanLock();
  if (!state) return null;
  const link = state.isOwner && path !== "subscription" && (
    <Link href={`${state.base}/subscription`} className="inline-flex min-h-8 items-center font-semibold underline underline-offset-2">
      {t("plan.seePlans")}
    </Link>
  );
  if (reason || (state.readOnly && path === "subscription"))
    return (
      <Bar tone="danger" icon={Lock}>
        {reason === "module" ? t("plan.moduleLocked") : t(state.isOwner ? "plan.readOnlyOwner" : "plan.readOnly")} {link}
      </Bar>
    );
  if (state.owner)
    return (
      <Bar tone="warn" icon={Clock3}>
        {t(state.owner.kind === "trial" ? "plan.trialEnds" : "plan.grace", { date: state.owner.date })} {link}
      </Bar>
    );
  return null;
}

function Bar({ tone, icon: Icon, children }: { tone: "warn" | "danger"; icon: typeof Lock; children: ReactNode }) {
  return (
    <div id="plan-banner" role="status" className={cx("no-print flex items-start justify-center gap-2 px-4 py-2 text-sm", tone === "warn" ? "bg-warn-50 text-warn" : "bg-danger-50 text-danger")}>
      <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <p>{children}</p>
    </div>
  );
}
