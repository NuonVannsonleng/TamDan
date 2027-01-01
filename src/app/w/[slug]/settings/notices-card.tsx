// Which short notices TamDan sends by itself. Everything starts switched off.
import { ActionForm, CheckboxField, SubmitButton } from "@/components/form";
import { Card, CardHeader } from "@/components/ui";
import { moduleEnabled, type WorkspaceCtx } from "@/server/access/context";
import { getT } from "@/server/i18n";
import { possibleNotices } from "@/server/services/auto-notices";
import { autoNoticesAction } from "./actions";

export async function NoticesCard({ ctx }: { ctx: WorkspaceCtx }) {
  const kinds = possibleNotices(ctx);
  if (!kinds.length) return null;
  const t = await getT();
  return (
    <Card aria-labelledby="notices-title">
      <CardHeader id="notices-title" title={t("messaging.autoSettings.title")} description={t("messaging.autoSettings.intro")} />
      <ActionForm action={autoNoticesAction} successMessage={t("settings.savedSettings")} className="space-y-4 p-4 sm:p-5">
        <input type="hidden" name="slug" value={ctx.institution.slug} />
        {kinds.map((k) => (
          <CheckboxField key={k} name="kinds" value={k} defaultChecked={ctx.institution.auto_notices.includes(k)} label={t(`messaging.autoSettings.${k}`)} hint={t(`messaging.autoSettings.${k}Hint`)} />
        ))}
        <p className="text-sm text-ink-muted">{t(moduleEnabled(ctx, "messaging") ? "messaging.autoSettings.channels" : "messaging.autoSettings.inboxOnly")}</p>
        <SubmitButton>{t("common.save")}</SubmitButton>
      </ActionForm>
    </Card>
  );
}
