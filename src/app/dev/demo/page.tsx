import { notFound } from "next/navigation";
import { Building2, Database, LogIn, Users } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Alert, Badge, Card, CardHeader, EmptyState, buttonClass } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getT } from "@/server/i18n";
import { devToolsEnabled } from "@/server/auth/mail";
import { demoOperatorAccount, listDemoAccounts, type DemoAccount } from "@/server/dev/seed";
import { loadDemoData, signInAsDemo } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Demo roles", robots: { index: false } };

/** LOCAL DEVELOPMENT ONLY: try each role with synthetic demo accounts. 404 unless dev tools are on. */
export default async function DemoRoles() {
  if (!devToolsEnabled()) notFound();
  const t = await getT();
  // English fallback until the keys exist in messages/*/core.json.
  const tt = (key: string, fallback: string) => {
    const s = t(key);
    return s === key ? fallback : s;
  };
  const accounts = await listDemoAccounts();
  const operator = await demoOperatorAccount();
  const bySlug = new Map<string, DemoAccount[]>();
  for (const a of accounts) bySlug.set(a.slug, [...(bySlug.get(a.slug) ?? []), a]);

  return (
    <PublicShell wide>
      <h1 className="mb-2 text-2xl font-semibold text-navy-900">{t("dev.demo")}</h1>
      <Alert tone="warning" className="mb-4">
        {t("dev.demoIntro")}
      </Alert>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <ActionButton action={loadDemoData} variant="primary" size="md" successMessage={tt("dev.seedDone", "Demo data is ready.")}>
          <Database aria-hidden className="h-4 w-4" />
          {tt("dev.loadDemo", "Load demo data")}
        </ActionButton>
        <p className="text-sm text-ink-muted">{tt("dev.loadDemoHint", "Safe to repeat: existing demo data is left unchanged.")}</p>
      </div>

      {accounts.length === 0 ? (
        <Card>
          <EmptyState icon={Users} title={tt("dev.noDemoAccounts", "No demo accounts yet")} body={t("dev.seedMissing")} />
        </Card>
      ) : (
        <div className="space-y-6">
          {operator && (
            <Card>
              <CardHeader title={t("platform.title")} description={t("dev.operatorHint")} />
              <form action={signInAsDemo} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <input type="hidden" name="userId" value={operator.userId} />
                <input type="hidden" name="slug" value="platform" />
                <div className="min-w-0">
                  <p className="font-medium text-ink">{operator.name}</p>
                  <p className="break-all text-sm text-ink-muted">{operator.email}</p>
                </div>
                <button type="submit" className={buttonClass("secondary", "md")}>
                  <LogIn aria-hidden className="h-4 w-4" />
                  {t("dev.signInAs", { name: operator.name })}
                </button>
              </form>
            </Card>
          )}
          {[...bySlug.entries()].map(([slug, list]) => (
            <Card key={slug} aria-labelledby={`inst-${slug}`}>
              <CardHeader
                id={`inst-${slug}`}
                title={
                  <span className="inline-flex items-center gap-2">
                    <Building2 aria-hidden className="h-4 w-4 text-ink-muted" />
                    {list[0].institution}
                  </span>
                }
                description={<Badge tone="warn">{t("common.demoData")}</Badge>}
              />
              <ul className="divide-y divide-line">
                {list.map((a) => (
                  <li key={a.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{a.name}</p>
                      <p className="break-all text-sm text-ink-muted">{a.email}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {a.roles.map((r) => (
                          <Badge key={r} tone="navy">
                            {t(`role.${r}`)}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <form action={signInAsDemo}>
                      <input type="hidden" name="userId" value={a.userId} />
                      <input type="hidden" name="slug" value={a.slug} />
                      <button type="submit" className={buttonClass("secondary", "md")}>
                        <LogIn aria-hidden className="h-4 w-4" />
                        {t("dev.signInAs", { name: a.name })}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </PublicShell>
  );
}
