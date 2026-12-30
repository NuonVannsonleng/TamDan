import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Alert, Badge, Card, EmptyState, LinkButton } from "@/components/ui";
import { Tick } from "@/components/verified";
import { verifiedKindKey } from "@/lib/verified";
import { getT } from "@/server/i18n";
import { requireUser } from "@/server/auth/session";
import { listMyWorkspaces, listSuspendedWorkspaces } from "@/server/services/institutions";
import { signOutAction } from "../actions";
import { SignOutForm } from "@/components/offline/sign-out";
import { OfflineGuard } from "@/components/offline/guard";

export const metadata = { title: "Your workspaces" };

export default async function Home() {
  const user = await requireUser("/home");
  const t = await getT();
  const [ws, paused] = await Promise.all([listMyWorkspaces(user.id), listSuspendedWorkspaces(user.id)]);
  return (
    <PublicShell wide>
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold text-heading">{t("workspaces.title")}</h1>
          <div className="flex flex-wrap items-center gap-x-4 text-sm">
            <Link href="/applications" className="inline-flex min-h-11 items-center text-brand-700 underline">
              {t("nav.myApplications")}
            </Link>
            <Link href="/account" className="inline-flex min-h-11 items-center text-brand-700 underline">
              {user.display_name}
            </Link>
            <SignOutForm action={signOutAction}>
              <button className="min-h-11 text-ink-muted underline">{t("common.signOut")}</button>
            </SignOutForm>
          </div>
        </div>
        <OfflineGuard userId={user.id} memberOf={ws.map((w) => w.id)} />
        {!user.email_verified_at && (
          <Alert tone="warning" className="mb-4">
            {t("auth.verifyRequired")} <Link href="/verify-pending" className="underline">{t("auth.verifyResend")}</Link>
          </Alert>
        )}
        {paused.map((p) => (
          <Alert key={p.id} tone="warning" className="mb-4" title={t("workspaces.suspended", { name: p.name })}>
            {t("workspaces.suspendedBody")}
          </Alert>
        ))}
        {(ws.length > 0 || paused.length === 0) && <Card>
          {ws.length === 0 ? (
            <EmptyState
              icon={Building2}
              title={t("workspaces.empty")}
              body={t("workspaces.emptyBody")}
              actions={<LinkButton href="/create">{t("landing.create")}</LinkButton>}
            />
          ) : (
            <ul className="divide-y divide-line">
              {ws.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span
                    aria-hidden
                    className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-navy-900 text-sm font-semibold text-white"
                    style={w.accent_color ? { background: w.accent_color } : undefined}
                  >
                    {w.logo_url ? <img src={w.logo_url} alt="" className="h-full w-full object-cover" /> : w.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 font-medium">
                      {w.name}
                      {w.verified && (
                        <>
                          <Tick className="h-4 w-4" />
                          <span className="sr-only">({t(verifiedKindKey(w.type))})</span>
                        </>
                      )}
                    </p>
                    <p className="flex flex-wrap gap-1 text-xs text-ink-muted">
                      {w.roles.map((r) => (
                        <Badge key={r} tone="navy">
                          {t(`role.${r}`)}
                        </Badge>
                      ))}
                      {!w.setup_completed_at && w.is_owner && <Badge tone="warn">{t("workspaces.setupIncomplete")}</Badge>}
                    </p>
                  </div>
                  <LinkButton href={!w.setup_completed_at && w.is_owner ? `/w/${w.slug}/setup` : `/w/${w.slug}`} size="sm">
                    {!w.setup_completed_at && w.is_owner ? t("workspaces.resumeSetup") : t("workspaces.open")}
                  </LinkButton>
                </li>
              ))}
            </ul>
          )}
        </Card>}
        {ws.length > 0 && (
          <LinkButton href="/create" variant="ghost" className="mt-4">
            <Plus aria-hidden className="h-4 w-4" /> {t("workspaces.createAnother")}
          </LinkButton>
        )}
      </div>
    </PublicShell>
  );
}
