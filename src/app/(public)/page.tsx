import Link from "next/link";
import { Building2, LogIn, MailOpen, ShieldCheck } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Card, LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";
import { getCurrentUser } from "@/server/auth/session";
import { PasteInviteForm } from "./forms";

export default async function Landing() {
  const t = await getT();
  const user = await getCurrentUser();
  return (
    <PublicShell wide>
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-navy-900 sm:text-3xl">{t("landing.title")}</h1>
        <p className="mt-2 text-ink-muted">{t("landing.body")}</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <Card className="flex flex-col p-5">
            <Building2 aria-hidden className="h-6 w-6 text-teal-700" />
            <h2 className="mt-3 font-semibold">{t("landing.create")}</h2>
            <p className="mt-1 flex-1 text-sm text-ink-muted">{t("landing.createHint")}</p>
            <LinkButton href="/create" className="mt-4">
              {t("landing.create")}
            </LinkButton>
          </Card>
          <Card className="flex flex-col p-5">
            <MailOpen aria-hidden className="h-6 w-6 text-teal-700" />
            <h2 className="mt-3 font-semibold">{t("landing.accept")}</h2>
            <p className="mt-1 flex-1 text-sm text-ink-muted">{t("landing.acceptHint")}</p>
            <div className="mt-4">
              <PasteInviteForm />
            </div>
          </Card>
          <Card className="flex flex-col p-5">
            <LogIn aria-hidden className="h-6 w-6 text-teal-700" />
            <h2 className="mt-3 font-semibold">{t("landing.signin")}</h2>
            <p className="mt-1 flex-1 text-sm text-ink-muted">{t("landing.signinHint")}</p>
            <LinkButton href={user ? "/home" : "/signin"} variant="secondary" className="mt-4">
              {user ? t("workspaces.title") : t("landing.signin")}
            </LinkButton>
          </Card>
        </div>
        <p className="mt-8 flex items-start gap-2 text-sm text-ink-muted">
          <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
          {t("landing.privacy")}
        </p>
        <p className="mt-2">
          <Link href="/pricing" className="inline-flex min-h-11 items-center text-sm text-teal-700 underline">
            {t("subscription.pricing.title")}
          </Link>
        </p>
        {process.env.TAMDAN_DEV_TOOLS === "1" && process.env.NODE_ENV !== "production" && (
          <p className="mt-4 text-sm">
            <Link href="/dev/demo" className="text-teal-700 underline">
              {t("dev.demo")}
            </Link>
            {" · "}
            <Link href="/dev/inbox" className="text-teal-700 underline">
              {t("dev.inbox")}
            </Link>
          </p>
        )}
      </div>
    </PublicShell>
  );
}
