import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { Card, LinkButton, PageHeader, cx } from "@/components/ui";
import { can, moduleEnabled, type WorkspaceCtx } from "@/server/access/context";
import { getT } from "@/server/i18n";
import { listName } from "@/server/nav";
import { getWorkspace } from "@/server/workspace";
import { guideFor, guideParts, OUTSIDE } from "@/lib/guides";
import { HUES } from "@/lib/hues";
import { ROLES, type Role } from "@/lib/permissions";
import { PrintButton } from "../reports/print-button";

export async function generateMetadata() {
  return { title: (await getT())("guide.title") };
}

/** Some tasks depend on the person, not only on the role. */
function applies(ctx: WorkspaceCtx, role: Role, key: string): boolean {
  if (key === "setup") return !ctx.institution.setup_completed_at;
  if (key === "askLeave") return ctx.isEmployee;
  if (key === "trips" && role === "staff") return ctx.isRouteStaff;
  if (key === "pay" && role === "guardian") return ctx.guardianOf.some((g) => g.canViewFees);
  return true;
}

/** How to do the few things a role does every week. Who invites people can open and print every role's guide. */
export default async function GuidePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ role?: string | string[] }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const base = `/w/${slug}`;
  const mine = ROLES.filter((r) => ctx.roles.has(r));
  const roles = can(ctx, "invitations.manage") ? [...mine, ...ROLES.filter((r) => !mine.includes(r))] : mine;
  const role = roles.find((r) => r === sp.role) ?? roles[0];
  const own = !!role && ctx.roles.has(role);
  const tasks = role ? guideFor(role, (m) => moduleEnabled(ctx, m)).filter((g) => !own || applies(ctx, role, g.key)) : [];
  const name = (ref: string) => (ref === "list.students" ? listName(ctx, "students", t) : ref === "list.classes" ? listName(ctx, "classes", t) : t(ref));
  return (
    <>
      <PageHeader title={role ? t("guide.titleFor", { role: t(`role.${role}`) }) : t("guide.title")} description={t("guide.intro")} actions={
          <div className="no-print">
            <PrintButton />
          </div>
        } />
      {roles.length > 1 && (
        <nav aria-label={t("guide.roles")} className="no-print mb-5 flex flex-wrap gap-1.5 text-sm">
          {roles.map((r) => (
            <Link
              key={r}
              href={`${base}/guide?role=${r}`}
              aria-current={r === role ? "page" : undefined}
              className={cx("inline-flex min-h-10 items-center rounded-full border px-3.5", r === role ? "border-brand-700 bg-brand-50 font-medium text-brand-800" : "border-line bg-card text-ink hover:bg-surface-2")}
            >
              {t(`role.${r}`)}
            </Link>
          ))}
        </nav>
      )}
      <ul className="grid max-w-5xl gap-4 lg:grid-cols-2 print:grid-cols-2 print:gap-3 print:text-xs">
        {tasks.map((g, i) => {
          const Icon = NAV_ICONS[g.icon];
          return (
            <li key={g.key} data-hue={i % HUES} className="break-inside-avoid">
              <Card className="flex h-full flex-col p-4 sm:p-5 print:p-3">
                <h2 className="flex items-center gap-3 text-lg font-semibold text-heading print:text-sm">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-hue-50 text-hue-ink print:hidden">
                    <Icon aria-hidden className="h-6 w-6" />
                  </span>
                  {t(`guide.tasks.${g.key}.title`)}
                </h2>
                <ol className="mt-4 flex-1 space-y-3 print:mt-2 print:space-y-1.5">
                  {Array.from({ length: g.steps }, (_, n) => (
                    <li key={n} className="flex gap-3">
                      <span aria-hidden className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line text-sm font-semibold tabular-nums text-ink-muted">
                        {n + 1}
                      </span>
                      <p className="min-w-0 text-pretty">
                        {guideParts(t(`guide.tasks.${g.key}.s${n + 1}`)).map((p, k) =>
                          typeof p === "string" ? (
                            p
                          ) : (
                            <strong key={k} className="font-semibold text-heading">
                              {name(p.ref)}
                            </strong>
                          ),
                        )}
                      </p>
                    </li>
                  ))}
                </ol>
                {own && g.path && (
                  <div className="no-print mt-4">
                    <LinkButton href={OUTSIDE.includes(g.path) ? g.path : `${base}${g.path}`} variant="secondary">
                      {t("guide.open")}
                      <span className="sr-only">: {t(`guide.tasks.${g.key}.title`)}</span>
                      <ArrowRight aria-hidden className="h-4 w-4" />
                    </LinkButton>
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}
