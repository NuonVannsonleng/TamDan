import { WorkspaceShell } from "@/components/shell";
import { getWorkspace } from "@/server/workspace";
import { buildNav } from "@/server/nav";
import { listMyWorkspaces } from "@/server/services/institutions";
import { unreadCount } from "@/server/services/announcements";
import { signOutAction } from "@/app/(public)/actions";
import { can } from "@/server/access/context";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  return { title: { default: ctx.institution.name, template: `%s · ${ctx.institution.name}` } };
}

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getWorkspace(slug);
  const nav = buildNav(ctx);
  const [workspaces, unread] = await Promise.all([listMyWorkspaces(ctx.user.id), unreadCount(ctx)]);
  const canSearch = can(ctx, "students.view") || can(ctx, "employees.view") || can(ctx, "academics.view") || ctx.teachingSectionIds.length > 0;
  return (
    <WorkspaceShell
      institution={{ name: ctx.institution.name, slug: ctx.institution.slug, logoUrl: ctx.institution.logo_url, accent: safeAccent(ctx.institution.accent_color), isDemo: ctx.institution.is_demo }}
      user={{ name: ctx.user.displayName, email: ctx.user.email }}
      groups={nav.groups}
      mobile={nav.mobile}
      workspaces={workspaces.map((w) => ({ slug: w.slug, name: w.name }))}
      unread={unread}
      canSearch={canSearch}
      signOut={signOutAction}
    >
      {/* Keyed by workspace: switching remounts everything below, clearing prior client state. */}
      <div key={ctx.institution.id}>{children}</div>
    </WorkspaceShell>
  );
}

/** Use the institution accent only when white text on it meets WCAG AA (4.5:1). */
function safeAccent(hex: string | null): string | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return 1.05 / (L + 0.05) >= 4.5 ? hex : null;
}
