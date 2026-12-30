// Where the blue tick stands, at the top of the institution's settings. Only the owner opens that page.
import { ActionButton } from "@/components/form";
import { Card, LinkButton } from "@/components/ui";
import { Tick } from "@/components/verified";
import { intlLocale } from "@/lib/i18n";
import { verifiedKindKey } from "@/lib/verified";
import type { WorkspaceCtx } from "@/server/access/context";
import { getLocale, getT } from "@/server/i18n";
import { verificationState } from "@/server/services/verification";
import { withdrawVerificationAction } from "./actions";

export async function VerificationCard({ ctx }: { ctx: WorkspaceCtx }) {
  const t = await getT();
  const locale = intlLocale(await getLocale());
  const i = ctx.institution;
  const v = await verificationState(ctx);
  const day = (d: Date) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: i.timezone }).format(new Date(d));
  const open = v?.status === "open";

  let text: string;
  if (i.verified_at) text = t("verification.state.verified", { date: day(i.verified_at) });
  else if (open) text = t("verification.state.open", { date: day(v.created_at) });
  else if (v?.status === "verified") text = t("verification.state.renamed", { name: v.institution_name });
  else if (v?.status === "declined") text = t("verification.state.declined", { reason: v.reply });
  else if (v?.status === "removed") text = t("verification.state.removed", { reason: v.reply });
  else text = t("verification.state.none");

  return (
    <Card className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
      <Tick className={i.verified_at ? "h-12 w-12" : "h-12 w-12 opacity-35 grayscale"} />
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="font-semibold text-heading">{t(i.verified_at ? verifiedKindKey(i.type) : "verification.title")}</h2>
        <p className="mt-0.5 break-words text-sm text-ink-muted">{text}</p>
      </div>
      {open && (
        <ActionButton always action={withdrawVerificationAction} hidden={{ slug: i.slug, id: v.id }} confirm={t("verification.withdrawConfirm")} successMessage={t("verification.withdrawn")}>
          {t("verification.withdraw")}
        </ActionButton>
      )}
      {!open && !i.verified_at && (
        <LinkButton href={`/w/${i.slug}/settings/verification`} variant="secondary">
          {t(v ? "verification.askAgain" : "verification.ask")}
        </LinkButton>
      )}
    </Card>
  );
}
