import { notFound } from "next/navigation";
import { Activity } from "lucide-react";
import { PublicShell } from "@/components/brand";
import { Badge, Card, CardHeader, DefList, Table, Td, Th } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getCurrentUser } from "@/server/auth/session";
import { getT } from "@/server/i18n";
import { operatorInstitutions, serviceHealth } from "@/server/services/platform";
import { setStatusAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform console", robots: { index: false } };

export default async function PlatformConsole() {
  const user = await getCurrentUser();
  if (!user?.is_platform_operator) notFound();
  const t = await getT();
  const [insts, health] = await Promise.all([operatorInstitutions(user), serviceHealth(user)]);
  return (
    <PublicShell wide>
      <h1 className="mb-1 text-2xl font-semibold text-navy-900">{t("platform.title")}</h1>
      <p className="mb-6 text-sm text-ink-muted">{t("platform.intro")}</p>
      <Card className="mb-5">
        <CardHeader title={<span className="inline-flex items-center gap-2"><Activity aria-hidden className="h-4 w-4" />{t("platform.health")}</span>} />
        <div className="p-4">
          <DefList items={[[t("platform.engine"), health.engine], [t("platform.dbLatency"), `${health.dbLatencyMs} ms`], [t("platform.migrations"), String(health.migrations)]]} />
        </div>
      </Card>
      <Card>
        <Table caption={t("platform.institutions")}>
          <thead>
            <tr>
              <Th>{t("common.name")}</Th>
              <Th>{t("create.type")}</Th>
              <Th>{t("platform.members")}</Th>
              <Th>{t("common.status")}</Th>
              <Th><span className="sr-only">{t("common.actions")}</span></Th>
            </tr>
          </thead>
          <tbody>
            {insts.map((i) => (
              <tr key={i.id}>
                <Td>
                  {i.name} {i.is_demo && <Badge tone="warn">demo</Badge>}
                  <p className="text-xs text-ink-muted">/w/{i.slug}</p>
                </Td>
                <Td>{t(`type.${i.type}`)}</Td>
                <Td className="tabular-nums">{i.members}</Td>
                <Td>
                  <Badge tone={i.status === "active" ? "ok" : "danger"}>{t(`platform.status.${i.status}`)}</Badge>
                </Td>
                <Td className="text-right">
                  <ActionButton
                    action={setStatusAction}
                    hidden={{ id: i.id, status: i.status === "active" ? "suspended" : "active" }}
                    confirm={i.status === "active" ? t("platform.suspendConfirm") : undefined}
                  >
                    {i.status === "active" ? t("platform.suspend") : t("platform.activate")}
                  </ActionButton>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </PublicShell>
  );
}
