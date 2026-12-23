import Link from "next/link";
import { notFound } from "next/navigation";
import { BookCopy } from "lucide-react";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField, TextareaField } from "@/components/form";
import { Alert, Badge, Card, CardHeader, DefList, EmptyState, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, inCampusScope, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { listCampuses } from "@/server/services/campuses";
import { getTitle, isBorrower, listTitles } from "@/server/services/library";
import { fmtDate, fmtDateTime } from "../../../attendance/format";
import { addCopiesAction, archiveTitleAction, cancelHoldAction, copyStatusAction, updateCopyAction, updateTitleAction } from "../../actions";
import { CopyBadge, LibraryNotice, LibraryTabs } from "../../parts";
import { TitleFields } from "../title-fields";

export async function generateMetadata() {
  return { title: (await getT())("library.catalogue.title") };
}

const summaryCls = "flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline";

/** One title for library staff: its copies, where they are, and who is waiting. */
export default async function TitlePage({ params }: { params: Promise<{ slug: string; titleId: string }> }) {
  const { slug, titleId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "library")) return <LibraryNotice kind="off" t={t} />;
  if (!can(ctx, "library.manage")) notFound();
  const v = await getTitle(ctx, titleId).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const [campuses, { categories }] = await Promise.all([listCampuses(ctx), listTitles(ctx)]);
  const campusOptions = campuses.filter((c) => inCampusScope(ctx, "library.manage", c.id)).map((c) => ({ value: c.id, label: c.name }));
  const b = v.title;
  const base = `/w/${slug}/library`;

  return (
    <>
      <PageHeader title={b.title} description={b.author} back={{ href: `${base}/catalogue`, label: t("library.catalogue.title") }} />
      <LibraryTabs slug={slug} active="catalogue" mine={isBorrower(ctx)} t={t} />
      <div className="space-y-5">
        {b.archived_at && <Alert tone="warning">{t("library.catalogue.isArchived")}</Alert>}
        <Card>
          <CardHeader title={t("library.copies.title")} description={v.elsewhere ? t("library.copies.elsewhere", { n: v.elsewhere }) : undefined} />
          {v.copies.length === 0 ? (
            <EmptyState icon={BookCopy} title={t("library.copies.none")} body={t("library.copies.noneBody")} />
          ) : (
            <ul className="divide-y divide-line">
              {v.copies.map((c) => (
                <li key={c.id} className="space-y-2 px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-all font-mono text-sm font-semibold text-ink">{c.code}</h3>
                      <p className="break-words text-sm text-ink-muted">{[c.campus_name, c.shelf && t("library.copies.shelf", { shelf: c.shelf }), c.note].filter(Boolean).join(" · ")}</p>
                    </div>
                    <CopyBadge state={c.state} t={t} />
                  </div>
                  {c.loan && (
                    <p className="text-sm">
                      <Link href={`${base}/borrowers/${c.loan.person_id}`} className="inline-flex min-h-11 items-center font-medium text-brand-800 hover:underline">
                        {c.loan.name} · {c.loan.number}
                      </Link>{" "}
                      <span className="text-ink-muted">{t("library.loan.due", { date: fmtDate(locale, c.loan.due_on) })}</span>
                    </p>
                  )}
                  {c.held_for && <p className="text-sm text-ink-muted">{t("library.copies.heldFor", { name: c.held_for.name, date: fmtDate(locale, c.held_for.until) })}</p>}
                  <details>
                    <summary className={summaryCls}>{t("library.copies.change")}</summary>
                    <div className="space-y-4 pb-2 pt-2">
                      <ActionForm action={updateCopyAction} successMessage={t("common.saved")} className="grid gap-3 sm:grid-cols-2">
                        <input type="hidden" name="slug" value={slug} />
                        <input type="hidden" name="copyId" value={c.id} />
                        <TextField name="code" label={t("library.field.code")} required maxLength={60} defaultValue={c.code} autoComplete="off" />
                        <TextField name="shelf" label={t("library.field.shelf")} maxLength={60} defaultValue={c.shelf ?? ""} />
                        <SelectField name="campusId" label={t("label.campus")} required options={campusOptions} defaultValue={c.campus_id} />
                        <TextField name="note" label={t("library.field.note")} maxLength={300} defaultValue={c.note ?? ""} />
                        <div className="sm:col-span-2">
                          <SubmitButton variant="secondary">{t("common.save")}</SubmitButton>
                        </div>
                      </ActionForm>
                      {c.state === "on_loan" ? (
                        <p className="text-sm text-ink-muted">{t("library.error.statusOnLoan")}</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {c.status !== "active" && (
                            <ActionButton action={copyStatusAction} size="md" hidden={{ slug, copyId: c.id, status: "active" }}>
                              {t(c.status === "lost" ? "library.copies.markFound" : "library.copies.backInUse")}
                            </ActionButton>
                          )}
                          {c.status === "active" && (
                            <ActionButton action={copyStatusAction} size="md" confirm={t("library.copies.lostConfirm")} hidden={{ slug, copyId: c.id, status: "lost" }}>
                              {t("library.copies.markLost")}
                            </ActionButton>
                          )}
                          {c.status !== "withdrawn" && (
                            <ActionButton action={copyStatusAction} size="md" confirm={t("library.copies.withdrawConfirm")} hidden={{ slug, copyId: c.id, status: "withdrawn" }}>
                              {t("library.copies.withdraw")}
                            </ActionButton>
                          )}
                        </div>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {!b.archived_at && (
          <Card>
            <CardHeader title={t("library.copies.add")} />
            <ActionForm action={addCopiesAction} resetOnSuccess successMessage={t("library.copies.added")} className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="titleId" value={b.id} />
              <TextareaField name="codes" label={t("library.copies.codes")} hint={t("library.copies.codesHint")} required rows={3} className="sm:col-span-2" />
              <SelectField name="campusId" label={t("label.campus")} required options={campusOptions} defaultValue={campusOptions[0]?.value} />
              <TextField name="shelf" label={t("library.field.shelf")} maxLength={60} />
              <div className="sm:col-span-2">
                <SubmitButton>{t("library.copies.add")}</SubmitButton>
              </div>
            </ActionForm>
          </Card>
        )}

        {v.queue.length > 0 && (
          <Card>
            <CardHeader title={t("library.queue.title")} description={t("library.queue.intro")} />
            <ol className="divide-y divide-line">
              {v.queue.map((h) => (
                <li key={h.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-ink">{h.person ? h.person.name : t("library.holds.otherCampus")}</p>
                    <p className="break-words text-sm text-ink-muted">
                      {[h.person?.number, h.person?.detail, t("library.holds.since", { date: fmtDateTime(locale, h.requested_at, ctx.institution.timezone) })].filter(Boolean).join(" · ")}
                    </p>
                    <Badge tone={h.status === "ready" ? "ok" : "neutral"}>{h.status === "ready" ? t("library.hold.until", { date: fmtDate(locale, h.ready_until!) }) : t("library.hold.waiting")}</Badge>
                  </div>
                  {h.person && (
                    <ActionButton action={cancelHoldAction} size="md" confirm={t("library.holds.cancelConfirm")} hidden={{ slug, holdId: h.id }}>
                      {t("library.hold.cancel")}
                    </ActionButton>
                  )}
                </li>
              ))}
            </ol>
          </Card>
        )}

        <Card>
          <CardHeader title={t("library.catalogue.details")} />
          <div className="space-y-4 p-4 sm:p-5">
            <DefList
              items={[
                [t("library.field.isbn"), b.isbn],
                [t("library.field.category"), b.category],
                [t("library.field.language"), b.language],
                [t("library.field.publisher"), b.publisher],
                [t("library.field.year"), b.published_year ? String(b.published_year) : null],
                [t("library.field.description"), b.description],
              ]}
            />
            {v.canEditTitle ? (
              <>
                <details>
                  <summary className={summaryCls}>{t("library.catalogue.edit")}</summary>
                  <ActionForm action={updateTitleAction} successMessage={t("common.saved")} className="space-y-4 pt-2">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="titleId" value={b.id} />
                    <TitleFields v={b} categories={categories} t={t} />
                    <SubmitButton>{t("common.save")}</SubmitButton>
                  </ActionForm>
                </details>
                <ActionButton action={archiveTitleAction} size="md" confirm={b.archived_at ? undefined : t("library.catalogue.archiveConfirm")} hidden={{ slug, titleId: b.id, archived: b.archived_at ? "0" : "1" }}>
                  {t(b.archived_at ? "library.catalogue.restore" : "library.catalogue.archive")}
                </ActionButton>
              </>
            ) : (
              <p className="text-sm text-ink-muted">{t("library.error.sharedTitle")}</p>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
