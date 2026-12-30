import { PublicShell } from "@/components/brand";
import { Alert, Card, LinkButton } from "@/components/ui";
import { InstitutionLine, schoolView } from "@/components/institution";
import { verifiedKindKey } from "@/lib/verified";
import { getLocale, getT } from "@/server/i18n";
import { getCurrentUser } from "@/server/auth/session";
import { previewInvitation } from "@/server/services/invitations";
import { devToolsEnabled } from "@/server/auth/mail";
import { AcceptInviteForm, ResendVerification, DevInboxHint } from "../../forms";
import { signOutAction } from "../../actions";
import { SignOutForm } from "@/components/offline/sign-out";

export const metadata = { title: "Invitation" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getT();
  const p = await previewInvitation(token);
  const user = await getCurrentUser();
  const here = `/invite/${token}`;

  if (p.state === "invalid") {
    return (
      <PublicShell>
        <Alert tone="error">{t("invite.invalid")}</Alert>
      </PublicShell>
    );
  }
  const school = schoolView(p.institution, await getLocale());
  const roleLabel = t(`role.${p.role}`);
  return (
    <PublicShell>
      <h1 className="mb-2 text-2xl font-semibold text-heading">{t("invite.title", { institution: p.institution.name })}</h1>
      <p className="mb-6 text-ink-muted">{t("invite.body", { institution: p.institution.name, role: roleLabel })}</p>
      <Card className="space-y-4 p-5">
        <InstitutionLine school={school}>{school.verifiedOn && t(verifiedKindKey(school.type))}</InstitutionLine>
        {p.state === "revoked" && <Alert tone="error">{t("invite.revoked")}</Alert>}
        {p.state === "expired" && <Alert tone="error">{t("invite.expired")}</Alert>}
        {p.state === "accepted" && (
          <>
            <Alert tone="info">{t("invite.accepted")}</Alert>
            {user && <LinkButton href={`/w/${p.institution.slug}`}>{t("invite.openWorkspace")}</LinkButton>}
          </>
        )}
        {p.state === "pending" && (
          <>
            <p className="text-sm">{t("invite.boundTo", { email: p.email })}</p>
            {!user && (
              <div className="flex flex-col gap-2">
                <LinkButton href={`/signin?next=${encodeURIComponent(here)}`}>
                  {t("invite.signinToAccept", { email: p.email })}
                </LinkButton>
                <LinkButton variant="secondary" href={`/signup?next=${encodeURIComponent(here)}`}>
                  {t("invite.signupToAccept", { email: p.email })}
                </LinkButton>
              </div>
            )}
            {user && user.email.toLowerCase() !== p.email.toLowerCase() && (
              <>
                <Alert tone="warning">{t("invite.wrongAccount", { current: user.email, email: p.email })}</Alert>
                <SignOutForm action={signOutAction}>
                  <button className="text-sm text-brand-700 underline">{t("common.signOut")}</button>
                </SignOutForm>
              </>
            )}
            {user && user.email.toLowerCase() === p.email.toLowerCase() && !user.email_verified_at && (
              <>
                <Alert tone="warning">{t("auth.verifyRequired")}</Alert>
                <ResendVerification />
                {devToolsEnabled() && <DevInboxHint />}
              </>
            )}
            {user && user.email.toLowerCase() === p.email.toLowerCase() && user.email_verified_at && <AcceptInviteForm token={token} />}
          </>
        )}
      </Card>
    </PublicShell>
  );
}
