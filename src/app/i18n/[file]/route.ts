import { LOCALES } from "@/lib/i18n";
import { wordingFile } from "@/server/wording";

/** The interface text of one language. Public: it is the same for everyone and holds no records. */
// Not a static route: that would store a copy for every name somebody makes up. The CDN keeps the real ones.
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const locale = LOCALES.find((l) => file.startsWith(`${l}-`) && file.endsWith(".json"));
  if (!locale) return new Response(null, { status: 404 });
  const { body, src } = wordingFile(locale);
  // A tab that was open during an update may ask for the old name. It gets today's text, but doesn't keep it.
  const same = src.endsWith(`/${file}`);
  return new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": same ? "public, max-age=31536000, s-maxage=31536000, immutable" : "no-store" } });
}
