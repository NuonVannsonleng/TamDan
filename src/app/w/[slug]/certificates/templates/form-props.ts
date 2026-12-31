import "server-only";
import { createT, LOCALES, type Locale } from "@/lib/i18n";
import { messagesFor } from "@/lib/messages";
import type { WorkspaceCtx } from "@/server/access/context";
import { printedDate, NUMBER_TO_COME } from "../wording";
import { sheetLabels, type SheetLabels } from "../sheet";

export interface TemplateSample {
  labels: SheetLabels;
  /** Sample data for the live preview. */
  values: { name: string; number: string; event: string; programme: string; date: string };
  /** An example text the user may start from. */
  example: { title: string; body: string };
}

/** Samples in both languages, because the template's language may differ from the reader's. */
export function templateSamples(ctx: WorkspaceCtx): Record<Locale, TemplateSample> {
  const of = (l: Locale): TemplateSample => {
    const t = createT(messagesFor(l));
    return {
      labels: sheetLabels(t),
      values: {
        name: t("certificates.sample.name"),
        number: NUMBER_TO_COME,
        event: t("certificates.sample.event"),
        programme: t("certificates.sample.programme"),
        date: printedDate(ctx.today, l),
      },
      example: { title: t("certificates.example.title"), body: t("certificates.example.body") },
    };
  };
  return Object.fromEntries(LOCALES.map((l) => [l, of(l)])) as Record<Locale, TemplateSample>;
}
