import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from "@/components/form";
import { PersonPicker } from "@/components/person-picker";
import { Alert, Card, CardHeader, DefList, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/server/workspace";
import { getLocale, getT } from "@/server/i18n";
import { can, moduleEnabled } from "@/server/access/context";
import { AppError } from "@/server/errors";
import { CONDITIONS, getAsset, listLocations } from "@/server/services/inventory";
import { fmtDate } from "../../../attendance/format";
import { assetStatusAction, assignAssetAction, findPeopleAction, takeBackAction, updateAssetAction } from "../../actions";
import { AssetBadge, InventoryOff, InventoryTabs, ReturnBadge } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("inventory.equipment.title") };
}

/** One piece of equipment: give it to someone or take it back, then its details and history. */
export default async function AssetPage({ params }: { params: Promise<{ slug: string; assetId: string }> }) {
  const { slug, assetId } = await params;
  const ctx = await getWorkspace(slug);
  const t = await getT();
  const locale = await getLocale();
  if (!moduleEnabled(ctx, "inventory")) return <InventoryOff t={t} />;
  if (!can(ctx, "inventory.manage")) notFound();
  const { asset: a, history } = await getAsset(ctx, assetId).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const locations = await listLocations(ctx);
  const campuses = new Set(locations.map((l) => l.campus_id));
  const conditions = CONDITIONS.map((c) => ({ value: c, label: t(`inventory.condition.${c}`) }));
  const s = a.assignment;
  const requestKey = randomUUID();
  const status = (to: string, label: string, confirm?: string) => (
    <ActionButton action={assetStatusAction} size="md" confirm={confirm} hidden={{ slug, assetId: a.id, status: to }}>
      {label}
    </ActionButton>
  );

  return (
    <>
      <PageHeader title={`${a.item_name} · ${a.tag}`} description={[a.location_name, a.campus_name].join(" · ")} back={{ href: `/w/${slug}/inventory/items/${a.item_id}`, label: a.item_name }} />
      <InventoryTabs slug={slug} active="equipment" mine={ctx.isEmployee} t={t} />
      <div className="space-y-5">
        <Card>
          <CardHeader
            title={t(s ? "inventory.assign.withPerson" : "inventory.assign.title")}
            actions={
              <>
                <AssetBadge asset={a} t={t} />
                <ReturnBadge dueOn={s?.due_on ?? null} daysLate={a.days_late} locale={locale} t={t} />
              </>
            }
          />
          <div className="space-y-4 p-4 sm:p-5">
            {s ? (
              <>
                <div>
                  <p className="break-words font-medium text-ink">{[s.name, s.number, s.detail].filter(Boolean).join(" · ")}</p>
                  <p className="text-sm text-ink-muted">{t("inventory.assign.since", { date: fmtDate(locale, s.assigned_on) })}</p>
                </div>
                {s.left && <Alert tone="warning">{t("inventory.assign.left")}</Alert>}
                <ActionForm action={takeBackAction} className="grid gap-4 sm:grid-cols-2">
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="assignmentId" value={s.id} />
                  <SelectField name="condition" label={t("inventory.assign.returnCondition")} required options={conditions} defaultValue={a.condition} />
                  <TextField name="note" label={t("inventory.field.note")} maxLength={300} />
                  <CheckboxField name="toRepair" value="1" label={t("inventory.assign.toRepair")} />
                  <div className="sm:col-span-2">
                    <SubmitButton>{t("inventory.assign.takeBack")}</SubmitButton>
                  </div>
                </ActionForm>
                <details>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">{t("inventory.assign.theyLostIt")}</summary>
                  <ActionForm action={assetStatusAction} className="space-y-3 pt-2">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="assetId" value={a.id} />
                    <input type="hidden" name="status" value="lost" />
                    <TextField name="note" label={t("inventory.assign.lostNote")} required maxLength={300} />
                    <SubmitButton variant="danger">{t("inventory.equipment.markLost")}</SubmitButton>
                  </ActionForm>
                </details>
              </>
            ) : a.status === "in_service" ? (
              <ActionForm action={assignAssetAction} className="grid gap-4 sm:grid-cols-2">
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="assetId" value={a.id} />
                <input type="hidden" name="requestKey" value={requestKey} />
                <div className="sm:col-span-2">
                  <PersonPicker name="personId" label={t("inventory.assign.person")} search={findPeopleAction.bind(null, slug)} />
                </div>
                <TextField name="dueOn" type="date" min={ctx.today} label={t("inventory.assign.dueOn")} hint={t("inventory.assign.dueHint")} />
                <div className="sm:col-span-2">
                  <SubmitButton>{t("inventory.assign.submit")}</SubmitButton>
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm text-ink-muted">{t(`inventory.error.assign_${a.status}`)}</p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title={t("inventory.equipment.details")} />
          <div className="space-y-4 p-4 sm:p-5">
            <DefList
              items={[
                [t("inventory.field.tag"), a.tag],
                [t("inventory.field.serial"), a.serial_number],
                [t("inventory.field.condition"), t(`inventory.condition.${a.condition}`)],
                [t("inventory.field.location"), `${a.location_name} · ${a.campus_name}`],
                [t("inventory.field.note"), a.note],
              ]}
            />
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-700 hover:underline">{t("inventory.equipment.edit")}</summary>
              <ActionForm action={updateAssetAction} successMessage={t("common.saved")} className="grid gap-4 pt-2 sm:grid-cols-2">
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="assetId" value={a.id} />
                <input type="hidden" name="version" value={a.version} />
                <TextField name="tag" label={t("inventory.field.tag")} required maxLength={60} defaultValue={a.tag} autoComplete="off" />
                <TextField name="serialNumber" label={t("inventory.field.serial")} maxLength={100} defaultValue={a.serial_number ?? ""} autoComplete="off" />
                <SelectField
                  name="locationId"
                  label={t("inventory.field.location")}
                  required
                  options={locations.map((l) => ({ value: l.id, label: campuses.size > 1 ? `${l.name} · ${l.campus_name}` : l.name }))}
                  defaultValue={a.location_id}
                />
                <SelectField name="condition" label={t("inventory.field.condition")} required options={conditions} defaultValue={a.condition} />
                <TextField name="note" label={t("inventory.field.note")} maxLength={500} defaultValue={a.note ?? ""} className="sm:col-span-2" />
                <div className="sm:col-span-2">
                  <SubmitButton>{t("common.save")}</SubmitButton>
                </div>
              </ActionForm>
            </details>
            {!s && (
              <div className="flex flex-wrap gap-2">
                {a.status !== "in_service" && status("in_service", t("inventory.equipment.backInUse"))}
                {a.status === "in_service" && status("repair", t("inventory.equipment.sendToRepair"))}
                {a.status !== "lost" && a.status !== "retired" && status("lost", t("inventory.equipment.markLost"), t("inventory.equipment.lostConfirm"))}
                {a.status !== "retired" && status("retired", t("inventory.equipment.retire"), t("inventory.equipment.retireConfirm"))}
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title={t("inventory.assign.history")} />
          {history.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink-muted sm:px-5">{t("inventory.assign.noHistory")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((h) => (
                <li key={h.id} className="px-4 py-3 text-sm sm:px-5">
                  <p className="break-words font-medium text-ink">
                    {h.name} · {h.number}
                  </p>
                  <p className="break-words text-ink-muted">
                    {[
                      t("inventory.assign.dates", { from: fmtDate(locale, h.assigned_on), to: fmtDate(locale, h.returned_on!) }),
                      h.return_condition ? t(`inventory.condition.${h.return_condition}`) : t("inventory.status.lost"),
                      h.return_note,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
