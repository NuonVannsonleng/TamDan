import { getLocale, getT } from "@/server/i18n";
import { asHtml, asJson } from "@/server/personal-data-file";
import { copyOfPerson } from "@/server/services/personal-data";
import { download } from "../../../exports/respond";

export const dynamic = "force-dynamic";

/** GET /api/w/:slug/people/:personId/data?format=json: a copy of what the institution holds. Owners only. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const json = new URL(req.url).searchParams.get("format") === "json";
  return download(slug, async (ctx) => {
    const c = await copyOfPerson(ctx, personId);
    const t = await getT();
    const copy = { name: c.name, holder: c.institution, madeAt: new Date(), notes: [t("privacy.download.files"), t("privacy.download.confidential")], sections: c.sections };
    const filename = `personal-data-${ctx.today}`;
    return json ? { filename: `${filename}.json`, body: asJson(copy), type: "application/json" } : { filename: `${filename}.html`, body: asHtml(copy, await getLocale()), type: "text/html" };
  });
}
