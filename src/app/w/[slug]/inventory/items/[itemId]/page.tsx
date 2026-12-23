import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MapPin, Wrench } from "lucide-react";
import { ActionButton, ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { Alert, Badge, Card, CardHeader, DefList, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { CONDITIONS, getItem, listAssets, listItems, listLocations } from "@/server/services/inventory";
import { fmtDate, fmtDateTime } from "../../../attendance/format";
import { first, pageParam, type SP } from "../../../library/parts";
import { Pagination, hrefWith } from "../../../students/people-ui";
import { archiveItemAction, createAssetAction, updateItemAction } from "../../actions";
import { AssetBadge, InventoryOff, InventoryTabs, LowBadge, ReturnBadge } from "../../parts";
import { ItemFields } from "../item-fields";
import { StockForm } from "../stock-form";

export async function generateMetadata() {
  return { title: (await getT())("inventory.title") };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);

/** One item: move stock or see the equipment, then where it is and everything that happened. */
export default async function ItemPage({ params, searchParams }: { params: Promise<{ slug: string; itemId: string }>; searchParams: SP }) {
  const { slug, itemId } = await params;
  const sp = await searchParams;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "inventory")) return <InventoryOff t={t} />;
  if (!can(ctx, "inventory.manage")) notFound();
  const v = await getItem(ctx, itemId, { page: pageParam(sp.page) }).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const i = v.item;
  const stock = i.kind === "stock";
  const [locations, { categories }, assets] = await Promise.all([listLocations(ctx), listItems(ctx), stock ? null : listAssets(ctx, { itemId, page: pageParam(sp.assets) })]);
  const campuses = new Set(locations.map((l) => l.campus_id));
  const locationOptions = locations.map((l) => ({ value: l.id, label: campuses.size > 1 ? `${l.name} · ${l.campus_name}` : l.name }));
  const base = `/w/${slug}/inventory`;
  const here = `${base}/items/${i.id}`;
  const requestKey = randomUUID();
  const noLocation = (
    <EmptyState
      icon={MapPin}
      title={t("inventory.locations.needed")}
      body={t("inventory.locations.neededBody")}
      actions={
        <LinkButton href={`${base}/locations`} variant="secondary">
          {t("inventory.tabs.locations")}
        </LinkButton>
      }
    />
  );

  return (
    <>
      <PageHeader
        title={i.name}
        description={[t(`inventory.kind.${i.kind}`), i.code, i.category].filter(Boolean).join(" · ")}
        back={{ href: base, label: t("inventory.title") }}
      />
      <InventoryTabs slug={slug} active="items" mine={ctx.isEmployee} t={t} />
      <div className="space-y-5">
        {i.archived_at && <Alert tone="warning">{t("inventory.items.isArchived")}</Alert>}
        {stock ? (
          <>
            <div className="grid items-start gap-5 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader title={t("inventory.move.title")} />
                {i.archived_at ? (
                  <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("inventory.error.itemArchived")}</p>
                ) : locations.length === 0 ? (
                  noLocation
                ) : (
                  <StockForm slug={slug} itemId={i.id} unit={i.unit} today={ctx.today} requestKey={requestKey} locations={locationOptions} stock={v.stock} holders={v.holders} />
                )}
              </Card>
              <Card>
                <CardHeader title={t("inventory.items.onHand", { n: i.on_hand, unit: i.unit })} actions={i.low && <LowBadge t={t} />} description={i.reorder_level !== null && t("inventory.items.reorderAt", { n: i.reorder_level })} />
                {v.stock.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("inventory.items.noStock")}</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {v.stock.map((s) => (
                      <li key={s.location_id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm sm:px-5">
                        <span className="min-w-0 break-words">
                          {s.location_name}
                          <span className="text-ink-muted"> · {s.campus_name}</span>
                        </span>
                        <span className="font-semibold tabular-nums">{s.on_hand}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
            <Card>
              <CardHeader title={t("inventory.history.title")} description={t("inventory.history.intro")} />
              {v.movements.rows.length === 0 ? (
                <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("inventory.history.empty")}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {v.movements.rows.map((m) => (
                    <li key={m.id} className="flex items-start justify-between gap-3 px-4 py-3 sm:px-5">
                      <div className="min-w-0 text-sm">
                        <p className="break-words font-medium text-ink">
                          {t(`inventory.history.${m.kind}`)} · {m.location_name}
                          {(m.kind === "transfer_in" || m.kind === "transfer_out") && (
                            <span className="font-normal text-ink-muted">
                              {" "}
                              · {t(m.kind === "transfer_in" ? "inventory.history.from" : "inventory.history.to", { place: m.other_location ?? t("inventory.history.otherCampus") })}
                            </span>
                          )}
                        </p>
                        <p className="break-words text-ink-muted">{[fmtDate(locale, m.moved_on), m.person_name, m.reason].filter(Boolean).join(" · ")}</p>
                        <p className="break-words text-xs text-ink-muted">{t("inventory.history.by", { name: m.recorded_by, when: fmtDateTime(locale, m.created_at, ctx.institution.timezone) })}</p>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums">{signed(m.quantity)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <Pagination page={v.movements.page} pageSize={v.movements.pageSize} total={v.movements.total} t={t} href={(p) => hrefWith(here, { page: p > 1 ? p : "" })} />
            </Card>
          </>
        ) : (
          <>
            <Card>
              <CardHeader title={t("inventory.equipment.pieces")} />
              {assets!.rows.length === 0 ? (
                <EmptyState icon={Wrench} title={t("inventory.equipment.none")} body={t("inventory.equipment.noneBody")} />
              ) : (
                <ul className="divide-y divide-line">
                  {assets!.rows.map((a) => (
                    <li key={a.id}>
                      <Link href={`${base}/equipment/${a.id}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm hover:bg-surface sm:px-5">
                        <span className="min-w-0">
                          <span className="block break-all font-mono font-semibold text-ink">{a.tag}</span>
                          <span className="block break-words text-ink-muted">{[a.assignment?.name, a.location_name, t(`inventory.condition.${a.condition}`)].filter(Boolean).join(" · ")}</span>
                        </span>
                        <span className="flex flex-wrap gap-1.5">
                          <AssetBadge asset={a} t={t} />
                          <ReturnBadge dueOn={a.assignment?.due_on ?? null} daysLate={a.days_late} locale={locale} t={t} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Pagination page={assets!.page} pageSize={assets!.pageSize} total={assets!.total} t={t} href={(p) => hrefWith(here, { assets: p > 1 ? p : "" })} />
            </Card>
            {!i.archived_at && (
              <Card>
                <CardHeader title={t("inventory.equipment.add")} />
                {locations.length === 0 ? (
                  noLocation
                ) : (
                  <ActionForm action={createAssetAction} resetOnSuccess successMessage={t("inventory.equipment.added")} className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="itemId" value={i.id} />
                    <input type="hidden" name="requestKey" value={requestKey} />
                    <TextField name="tag" label={t("inventory.field.tag")} hint={t("inventory.field.tagHint")} required maxLength={60} autoComplete="off" />
                    <TextField name="serialNumber" label={t("inventory.field.serial")} maxLength={100} autoComplete="off" />
                    <SelectField name="locationId" label={t("inventory.field.location")} required options={locationOptions} defaultValue={first(sp.location) || locationOptions[0]?.value} />
                    <SelectField name="condition" label={t("inventory.field.condition")} required options={CONDITIONS.map((c) => ({ value: c, label: t(`inventory.condition.${c}`) }))} defaultValue="good" />
                    <TextField name="note" label={t("inventory.field.note")} maxLength={500} className="sm:col-span-2" />
                    <div className="sm:col-span-2">
                      <SubmitButton>{t("inventory.equipment.add")}</SubmitButton>
                    </div>
                  </ActionForm>
                )}
              </Card>
            )}
          </>
        )}

        <Card>
          <CardHeader title={t("inventory.items.details")} actions={i.archived_at && <Badge>{t("inventory.items.archived")}</Badge>} />
          <div className="space-y-4 p-4 sm:p-5">
            <DefList
              items={[
                [t("inventory.field.code"), i.code],
                [t("inventory.field.category"), i.category],
                [t("inventory.field.unit"), i.unit],
                ...(stock ? [[t("inventory.field.reorder"), i.reorder_level === null ? t("common.notSet") : String(i.reorder_level)] as [string, string]] : []),
              ]}
            />
            {v.canEdit ? (
              <>
                <details>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">{t("inventory.items.edit")}</summary>
                  <ActionForm action={updateItemAction} successMessage={t("common.saved")} className="space-y-4 pt-2">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="itemId" value={i.id} />
                    <ItemFields v={i} categories={categories} t={t} />
                    <SubmitButton>{t("common.save")}</SubmitButton>
                  </ActionForm>
                </details>
                <ActionButton action={archiveItemAction} size="md" confirm={i.archived_at ? undefined : t("inventory.items.archiveConfirm")} hidden={{ slug, itemId: i.id, archived: i.archived_at ? "0" : "1" }}>
                  {t(i.archived_at ? "inventory.items.restore" : "inventory.items.archive")}
                </ActionButton>
              </>
            ) : (
              <p className="text-sm text-ink-muted">{t("inventory.error.sharedItem")}</p>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
