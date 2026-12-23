// Grading schemes, configured by each institution. TamDan never assumes a country's scale; the
// optional example is clearly labelled as an example to edit.
import { notFound } from "next/navigation";
import { Scale, Star } from "lucide-react";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { AppError } from "@/server/errors";
import { listSchemes, type Scheme } from "@/server/services/grading";
import { archiveSchemeAction, loadExampleSchemeAction, setDefaultSchemeAction } from "../actions";
import { fmtNum } from "../ui";
import { SchemeEditor } from "./scheme-editor";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("gradebook.schemes.title") };
}

export default async function SchemesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  let schemes: Scheme[];
  try {
    schemes = await listSchemes(ctx, { includeArchived: true });
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const active = schemes.filter((s) => !s.archivedAt);
  const archived = schemes.filter((s) => s.archivedAt);

  return (
    <>
      <PageHeader back={{ href: `/w/${slug}/gradebook`, label: t("gradebook.title") }} title={t("gradebook.schemes.title")} description={t("gradebook.schemes.intro")} />

      {active.length === 0 && (
        <Card className="mb-5">
          <EmptyState
            icon={Scale}
            title={t("gradebook.schemes.empty")}
            body={t("gradebook.schemes.emptyBody")}
            actions={
              <ActionButton action={loadExampleSchemeAction} hidden={{ slug }} variant="secondary" size="md">
                {t("gradebook.schemes.loadExample")}
              </ActionButton>
            }
          />
          <p className="px-6 pb-6 text-center text-xs text-ink-muted">{t("gradebook.schemes.exampleNote")}</p>
        </Card>
      )}

      <div className="space-y-5">
        {active.map((s) => (
          <Card key={s.id}>
            <CardHeader
              title={
                <span className="inline-flex flex-wrap items-center gap-2">
                  {s.name}
                  {s.isDefault && (
                    <Badge tone="brand" icon={Star}>
                      {t("gradebook.schemes.default")}
                    </Badge>
                  )}
                </span>
              }
              description={t("gradebook.schemes.summary", { bands: s.bands.length, pct: fmtNum(s.passPercent), sections: s.sectionCount })}
              actions={
                <>
                  {!s.isDefault && (
                    <ActionButton action={setDefaultSchemeAction} hidden={{ slug, schemeId: s.id }}>
                      {t("gradebook.schemes.setDefault")}
                    </ActionButton>
                  )}
                  {(!s.isDefault || active.length === 1) && (
                    <ActionButton action={archiveSchemeAction} hidden={{ slug, schemeId: s.id }} confirm={t("gradebook.schemes.archiveConfirm")}>
                      {t("gradebook.schemes.archive")}
                    </ActionButton>
                  )}
                </>
              }
            />
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium text-brand-700 sm:px-5">{t("gradebook.schemes.edit")}</summary>
              <div className="border-t border-line p-4 sm:p-5">
                <SchemeEditor slug={slug} scheme={{ id: s.id, name: s.name, passPercent: s.passPercent, isDefault: s.isDefault, bands: s.bands }} />
              </div>
            </details>
            <ul className="flex flex-wrap gap-2 border-t border-line px-4 py-3 text-sm sm:px-5" aria-label={t("gradebook.schemes.bands")}>
              {s.bands.map((b) => (
                <li key={b.label} className="rounded-lg border border-line px-2.5 py-1 tabular-nums">
                  <strong>{b.label}</strong> ≥ {fmtNum(b.minPercent)}%{b.gradePoints !== null ? ` · ${fmtNum(b.gradePoints)}` : ""}
                  {!b.isPassing && <span className="text-ink-muted"> · {t("gradebook.schemes.notPassing")}</span>}
                </li>
              ))}
              {s.bands.length === 0 && <li className="text-ink-muted">{t("gradebook.schemes.noBands")}</li>}
            </ul>
          </Card>
        ))}

        <Card>
          <CardHeader title={t("gradebook.schemes.new")} />
          <div className="p-4 sm:p-5">
            <SchemeEditor slug={slug} />
          </div>
        </Card>

        {archived.length > 0 && (
          <Card>
            <CardHeader title={t("gradebook.schemes.archived")} />
            <ul className="divide-y divide-line">
              {archived.map((s) => (
                <li key={s.id} className="px-4 py-3 text-sm sm:px-5">
                  {s.name}
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Alert tone="info">{t("gradebook.schemes.noNational")}</Alert>
      </div>
    </>
  );
}
