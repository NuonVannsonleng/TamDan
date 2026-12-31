import { Badge, Card, CardHeader, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { SettingsNoAccess } from "../no-access";
import { listMembers } from "@/server/services/members";
import { listCampuses } from "@/server/services/campuses";
import { ROLES, canGrantRole } from "@/lib/permissions";
import { GrantRoleForm, TransferOwnershipForm } from "../client";
import { revokeGrantAction, endMembershipAction } from "../actions";

export const metadata = { title: "Members" };

export default async function MembersPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "members.view")) return <SettingsNoAccess titleKey="members.title" />;
  const t = await getT();
  const [members, campuses] = await Promise.all([listMembers(ctx), listCampuses(ctx)]);
  const manage = can(ctx, "members.manage");
  const myGrants = { roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) };
  const grantable = ROLES.filter((r) => !["student", "guardian"].includes(r) && canGrantRole(myGrants, r, null));
  return (
    <>
      <PageHeader title={t("members.title")} description={t("members.intro")} />
      <div className="space-y-3">
        {members.map((m) => (
          <Card key={m.membership_id}>
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {m.display_name} {m.membership_id === ctx.membershipId && <span className="text-xs text-ink-muted">{t("members.you")}</span>}
                </p>
                <p className="break-all text-sm text-ink-muted">{m.email}</p>
                {m.status !== "active" && <Badge tone="danger">{t(`members.status.${m.status}`)}</Badge>}
                <ul className="mt-2 flex flex-wrap gap-2">
                  {m.grants.map((g) => (
                    <li key={g.id} className="flex max-w-full items-center gap-1 *:first:min-w-0 *:first:whitespace-normal">
                      <Badge tone={g.role === "owner" ? "brand" : "navy"}>
                        {t(`role.${g.role}`)} · {g.campus_name ?? t("common.wholeInstitution")}
                      </Badge>
                      {manage && canGrantRole(myGrants, g.role, g.campus_id) && (
                        <ActionButton always action={revokeGrantAction} hidden={{ slug, id: g.id }} confirm={t("members.revokeConfirm")} variant="ghost">
                          <span className="sr-only">
                            {t("members.revoke")} {t(`role.${g.role}`)}
                          </span>
                          <span aria-hidden>×</span>
                        </ActionButton>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
              {manage && m.status === "active" && m.membership_id !== ctx.membershipId && (
                <ActionButton always action={endMembershipAction} hidden={{ slug, id: m.membership_id }} confirm={t("members.endConfirm")} variant="ghost">
                  {t("members.endMembership")}
                </ActionButton>
              )}
            </div>
            {manage && m.status === "active" && grantable.length > 0 && (
              <details className="border-t border-line px-4 py-1">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700">{t("members.grant")}</summary>
                <div className="pb-3 pt-1">
                  <GrantRoleForm slug={slug} membershipId={m.membership_id} roles={grantable} campuses={campuses} />
                </div>
              </details>
            )}
          </Card>
        ))}
      </div>
      {ctx.roles.has("owner") && (
        <Card className="mt-6">
          <CardHeader title={t("members.transfer")} description={t("members.transferHint")} />
          <div className="p-4">
            <TransferOwnershipForm
              slug={slug}
              members={members.filter((m) => m.membership_id !== ctx.membershipId && m.status === "active").map((m) => ({ id: m.membership_id, name: `${m.display_name} (${m.email})` }))}
            />
          </div>
        </Card>
      )}
    </>
  );
}
