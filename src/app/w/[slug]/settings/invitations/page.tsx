import { MailPlus } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th, type BadgeTone } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT, getLocale } from "@/server/i18n";
import { can } from "@/server/access/context";
import { SettingsNoAccess } from "../no-access";
import { listInvitations } from "@/server/services/invitations";
import { listCampuses } from "@/server/services/campuses";
import { ROLES, canGrantRole } from "@/lib/permissions";
import { intlLocale } from "@/lib/i18n";
import { InviteForm } from "../client";
import { revokeInviteAction, resendInviteAction } from "../actions";

export const metadata = { title: "Invitations" };

const tone: Record<string, BadgeTone> = { pending: "teal", accepted: "ok", revoked: "danger", expired: "warn" };

export default async function InvitationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "invitations.manage")) return <SettingsNoAccess titleKey="invitations.title" />;
  const t = await getT();
  const fmt = new Intl.DateTimeFormat(intlLocale(await getLocale()), { dateStyle: "medium", timeZone: ctx.institution.timezone });
  const [invites, campuses] = await Promise.all([listInvitations(ctx), listCampuses(ctx)]);
  const grantable = ROLES.filter(
    (r) => r !== "finance_officer" && canGrantRole({ roles: ctx.grants.map((g) => ({ role: g.role, campusId: g.campusId })) }, r, null),
  );
  return (
    <>
      <PageHeader title={t("invitations.title")} description={t("invitations.intro")} />
      <Card className="mb-5">
        <CardHeader title={t("invitations.new")} />
        <div className="p-4 sm:p-5">
          <InviteForm slug={slug} roles={grantable} campuses={campuses} defaultRole={grantable.includes("teacher") ? "teacher" : grantable[0]} />
        </div>
      </Card>
      <Card>
        {invites.length === 0 ? (
          <EmptyState icon={MailPlus} title={t("invitations.empty")} body={t("invitations.emptyBody")} />
        ) : (
          <Table caption={t("invitations.title")}>
            <thead>
              <tr>
                <Th>{t("common.email")}</Th>
                <Th>{t("invitations.role")}</Th>
                <Th>{t("common.status")}</Th>
                <Th>
                  <span className="sr-only">{t("common.actions")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {invites.map((i) => (
                <tr key={i.id}>
                  <Td>
                    <span className="break-all">{i.email}</span>
                    {i.invited_by_name && <p className="text-xs text-ink-muted">{t("invitations.invitedBy", { name: i.invited_by_name })}</p>}
                  </Td>
                  <Td>
                    {t(`role.${i.role}`)}
                    <p className="text-xs text-ink-muted">{i.campus_name ?? t("common.wholeInstitution")}</p>
                  </Td>
                  <Td>
                    <Badge tone={tone[i.status]}>{t(`invitations.status.${i.status}`)}</Badge>
                    {i.status === "pending" && <p className="mt-1 text-xs text-ink-muted">{t("invitations.expires", { date: fmt.format(new Date(i.expires_at)) })}</p>}
                  </Td>
                  <Td className="text-right">
                    {(i.status === "pending" || i.status === "expired") && !i.replaced_by && (
                      <div className="flex flex-wrap justify-end gap-2">
                        <ActionButton action={resendInviteAction} hidden={{ slug, id: i.id }} successMessage={t("invitations.resent")}>
                          {t("invitations.resend")}
                        </ActionButton>
                        {i.status === "pending" && (
                          <ActionButton action={revokeInviteAction} hidden={{ slug, id: i.id }} confirm={t("invitations.revokeConfirm")} variant="ghost">
                            {t("invitations.revoke")}
                          </ActionButton>
                        )}
                      </div>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
