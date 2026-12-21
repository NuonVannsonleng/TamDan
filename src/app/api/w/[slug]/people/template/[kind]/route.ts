// Downloadable CSV template for the people import wizard (permission-checked, never cached).
import { getCurrentUser } from "@/server/auth/session";
import { can, loadWorkspaceCtx } from "@/server/access/context";
import { csvTemplate, type ImportKind } from "@/server/services/imports";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; kind: string }> }) {
  const { slug, kind } = await params;
  if (kind !== "students" && kind !== "employees") return new Response("Not found", { status: 404, headers: NO_STORE });
  const user = await getCurrentUser();
  if (!user) return new Response("Sign in required", { status: 401, headers: NO_STORE });
  const ctx = await loadWorkspaceCtx(user, slug);
  if (!ctx) return new Response("Not found", { status: 404, headers: NO_STORE });
  if (!can(ctx, kind === "students" ? "students.import" : "employees.import")) return new Response("Forbidden", { status: 403, headers: NO_STORE });
  return new Response(csvTemplate(kind as ImportKind), {
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="tamdan-${kind}-template.csv"`,
    },
  });
}
