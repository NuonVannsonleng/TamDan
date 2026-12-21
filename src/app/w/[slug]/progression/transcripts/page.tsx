// Find a learner to open their transcript (staff in campus scope).
import Link from "next/link";
import { notFound } from "next/navigation";
import { Search } from "lucide-react";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { inputClass } from "@/components/form";
import { getWorkspace } from "@/server/workspace";
import { getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { searchStudents } from "@/server/services/students";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("progression.transcript.lookup") };
}

export default async function TranscriptSearchPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  if (!moduleEnabled(ctx, "progression") || !(can(ctx, "progression.manage") || can(ctx, "grades.view"))) notFound();
  const q = (sp.q ?? "").slice(0, 100);
  const found = q && can(ctx, "students.view") ? await searchStudents(ctx, q, 25) : { rows: [], total: 0 };
  const base = `/w/${slug}/progression`;
  return (
    <>
      <PageHeader title={t("progression.transcript.lookup")} description={t("progression.transcript.lookupIntro")} back={{ href: base, label: t("progression.title") }} />
      <Card className="mb-5">
        <form method="get" className="flex flex-wrap items-end gap-3 p-4 sm:p-5">
          <div className="min-w-0 flex-1">
            <label htmlFor="tr-q" className="mb-1 block text-sm font-medium">
              {t("progression.transcript.search")}
            </label>
            <input id="tr-q" name="q" type="search" defaultValue={q} className={inputClass} />
          </div>
          <button type="submit" className={buttonClass("primary")}>
            <Search aria-hidden className="h-4 w-4" />
            {t("progression.transcript.find")}
          </button>
        </form>
      </Card>
      {q && (
        <Card>
          {found.rows.length === 0 ? (
            <EmptyState icon={Search} title={t("progression.transcript.noMatch")} />
          ) : (
            <ul className="divide-y divide-line">
              {found.rows.map((r) => (
                <li key={r.person_id}>
                  <Link href={`${base}/transcripts/${r.person_id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2 sm:px-5">
                    <span className="break-words font-medium">
                      {r.display_name}
                      {r.local_name ? ` (${r.local_name})` : ""}
                    </span>
                    <span className="font-mono text-xs text-ink-muted">{r.student_number}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
