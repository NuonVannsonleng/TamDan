import { Badge, Card, CardHeader, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { SettingsNoAccess } from "./no-access";
import { listCampuses } from "@/server/services/campuses";
import { TEMPLATES } from "@/lib/templates";
import { VerificationCard } from "./verification/card";
import { TwoStepCard } from "./two-step-card";
import { NoticesCard } from "./notices-card";
import { GeneralSettingsForm, BrandingForm, LabelsModulesForm, CampusRow, AddCampusForm } from "./institution-forms";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  if (!can(ctx, "institution.manage")) return <SettingsNoAccess titleKey="settings.title" />;
  const t = await getT();
  const campuses = await listCampuses(ctx);
  const inst = ctx.institution;
  return (
    <>
      <PageHeader title={t("settings.title")} />
      <div className="space-y-5">
        <VerificationCard ctx={ctx} />
        <TwoStepCard ctx={ctx} />
        <Card>
          <CardHeader title={t("settings.general")} />
          <div className="p-4 sm:p-5">
            <GeneralSettingsForm slug={slug} inst={inst} verified={!!inst.verified_at} />
          </div>
        </Card>
        <Card>
          <CardHeader title={t("settings.branding")} />
          <div className="p-4 sm:p-5">
            <BrandingForm slug={slug} accent={inst.accent_color} logoUrl={inst.logo_url} />
          </div>
        </Card>
        <Card>
          <CardHeader title={t("setup.s2")} description={t(`type.${inst.type}`)} />
          <div className="p-4 sm:p-5">
            <LabelsModulesForm
              slug={slug}
              type={inst.type}
              labels={inst.labels as Record<string, string>}
              defaults={{ ...TEMPLATES[inst.type].labels, ...TEMPLATES[inst.type].lists }}
              modules={inst.modules as Record<string, boolean>}
              planModules={ctx.plan.modules}
              workingDays={inst.working_days}
            />
          </div>
        </Card>
        <NoticesCard ctx={ctx} />
        <Card>
          <CardHeader title={t("settings.campuses")} />
          <ul className="space-y-3 p-4 sm:p-5">
            {campuses.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2">
                <CampusRow slug={slug} id={c.id} name={c.name} />
                {c.is_default && <Badge tone="brand">{t("settings.defaultCampus")}</Badge>}
              </li>
            ))}
          </ul>
          <div className="border-t border-line p-4 sm:p-5">
            <AddCampusForm slug={slug} />
          </div>
        </Card>
      </div>
    </>
  );
}
