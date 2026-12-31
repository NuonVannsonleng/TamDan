import { getCurrentUser } from "@/server/auth/session";
import { getLocale } from "@/server/i18n";
import { asHtml, asJson } from "@/server/personal-data-file";
import { copyOfAccount } from "@/server/services/account-data";
import { attachment } from "../../w/[slug]/exports/respond";

export const dynamic = "force-dynamic";

/** GET /api/account/data?format=json: what TamDan keeps about the signed-in person's own account. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not found", { status: 404 });
  const c = await copyOfAccount(user.id);
  const copy = { name: c.name, holder: "TamDan", madeAt: new Date(), notes: [], sections: c.sections };
  return new URL(req.url).searchParams.get("format") === "json"
    ? attachment({ filename: "tamdan-account.json", body: asJson(copy), type: "application/json" })
    : attachment({ filename: "tamdan-account.html", body: asHtml(copy, await getLocale()), type: "text/html" });
}
