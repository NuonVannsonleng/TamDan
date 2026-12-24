"use server";
// LOCAL DEVELOPMENT ONLY. Every action refuses unless devToolsEnabled() (TAMDAN_DEV_TOOLS=1 and
// NODE_ENV !== production). Only synthetic demo accounts (@demo.tamdan.test with a membership in
// an is_demo institution) can be switched to; no credentials are involved or stored.
import { notFound, redirect } from "next/navigation";
import { devToolsEnabled } from "@/server/auth/mail";
import { getSessionToken, setSessionCookie } from "@/server/auth/session";
import { createSession, revokeSessionToken } from "@/server/services/accounts";
import { demoOperatorAccount, listDemoAccounts, seedDemo } from "@/server/dev/seed";
import { seedShowcase } from "@/server/dev/seed-showcase";
import { run } from "@/server/action";
import { AppError } from "@/server/errors";

export async function signInAsDemo(fd: FormData): Promise<void> {
  if (!devToolsEnabled()) notFound();
  const userId = String(fd.get("userId") ?? "");
  const slug = String(fd.get("slug") ?? "");
  if (slug === "platform") {
    const op = await demoOperatorAccount();
    if (!op || op.userId !== userId) notFound();
    await switchTo(op.userId);
    redirect("/platform");
  }
  // Re-check on the server: the account must be a demo account with access to that demo workspace.
  const account = (await listDemoAccounts()).find((a) => a.userId === userId && a.slug === slug);
  if (!account) notFound();
  await switchTo(account.userId);
  redirect(`/w/${account.slug}`);
}

async function switchTo(userId: string) {
  const old = await getSessionToken();
  if (old) await revokeSessionToken(old);
  await setSessionCookie(await createSession(userId, "demo-role-switcher"));
}

export async function loadDemoData() {
  return run(async () => {
    if (!devToolsEnabled()) throw new AppError("forbidden", "dev.disabled");
    const r = await seedDemo();
    await seedShowcase();
    return { created: r.created, accounts: r.accounts.length };
  });
}
