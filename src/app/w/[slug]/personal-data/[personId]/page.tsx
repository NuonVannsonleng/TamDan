import { notFound } from "next/navigation";
import { Download, FileJson, ShieldAlert, Trash2, Check } from "lucide-react";
import { Alert, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { buttonClass } from "@/components/ui";
import { ActionForm, CheckboxField, SubmitButton, TextField } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { personalDataState } from "@/server/services/personal-data";
import { erasePersonAction } from "./actions";

export const metadata = { title: "Personal data" };

export default async function PersonalDataPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!can(ctx, "ownership.manage"))
    return (
      <Card>
        <EmptyState icon={ShieldAlert} title={t("people.denied.title")} body={t("people.denied.body")} />
      </Card>
    );
  const p = await personalDataState(ctx, personId).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const back = p.kind === "student" || p.kind === "employee" ? { href: `/w/${slug}/${p.kind}s/${p.personId}`, label: p.name } : { href: `/w/${slug}/students`, label: t("people.students.title") };
  const file = `/api/w/${slug}/people/${p.personId}/data`;
  return (
    <>
      <PageHeader title={t("privacy.title")} description={t("privacy.intro", { institution: ctx.institution.name, name: p.name })} back={back} />
      <div className="max-w-3xl space-y-5">
        <Card>
          <CardHeader title={t("privacy.download.title")} description={t("privacy.download.body")} />
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap gap-2">
              <a href={file} download className={buttonClass("primary")}>
                <Download aria-hidden className="h-4 w-4" />
                {t("privacy.download.page")}
              </a>
              <a href={`${file}?format=json`} download className={buttonClass("secondary")}>
                <FileJson aria-hidden className="h-4 w-4" />
                {t("privacy.download.json")}
              </a>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-muted">
              <li>{t("privacy.download.files")}</li>
              <li>{t("privacy.download.confidential")}</li>
              <li>{t("privacy.download.english")}</li>
            </ul>
          </div>
        </Card>
        {p.erased ? (
          <Alert tone="info">{t("privacy.erase.erased")}</Alert>
        ) : (
          <Card>
            <CardHeader title={t("privacy.erase.title")} description={t("privacy.erase.body")} />
            <div className="space-y-5 p-5">
              <Alert tone="warning">{t("privacy.erase.law")}</Alert>
              <div className="grid gap-5 sm:grid-cols-2">
                <What title={t("privacy.erase.goes")} icon={<Trash2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-danger" />} items={[1, 2, 3].map((i) => t(`privacy.erase.goes${i}`))} />
                <What title={t("privacy.erase.stays")} icon={<Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ok" />} items={[1, 2, 3, 4].map((i) => t(`privacy.erase.stays${i}`))} />
              </div>
              {p.guardians.length > 0 && (
                <div className="text-sm">
                  <p>{t("privacy.erase.guardians")}</p>
                  <ul className="mt-1 list-disc pl-5 font-medium">
                    {p.guardians.map((g) => (
                      <li key={g.id}>{g.name}</li>
                    ))}
                  </ul>
                </div>
              )}
              {p.blockers.length > 0 ? (
                <Alert tone="info" title={t("privacy.erase.blocked")}>
                  <ul className="list-disc pl-5">
                    {p.blockers.map((b) => (
                      <li key={b}>{t(b)}</li>
                    ))}
                  </ul>
                </Alert>
              ) : (
                <ActionForm action={erasePersonAction} always successMessage={t("privacy.erase.done")} className="space-y-4 border-t border-line pt-5">
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="personId" value={p.personId} />
                  <TextField name="typedName" label={t("privacy.erase.typeName", { name: p.name })} autoComplete="off" required />
                  <CheckboxField name="understood" label={t("privacy.erase.understood")} required />
                  <SubmitButton variant="danger">{t("privacy.erase.button")}</SubmitButton>
                </ActionForm>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

function What({ title, icon, items }: { title: string; icon: React.ReactNode; items: string[] }) {
  return (
    <div>
      <h3 className="font-medium text-heading">{title}</h3>
      <ul className="mt-2 space-y-2 text-sm">
        {items.map((x) => (
          <li key={x} className="flex gap-2">
            {icon}
            <span>{x}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
