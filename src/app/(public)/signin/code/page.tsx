// The second step of signing in. Without a right password just before, it goes back to the first.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getPendingToken, getCurrentUser } from "@/server/auth/session";
import { getT } from "@/server/i18n";
import { AuthScene } from "../../auth-scene";
import { SceneLine } from "../../scene-line";
import { SecondStepForm } from "./form";

export const metadata = { title: "Enter your code" };

export default async function SecondStep({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await getCurrentUser()) redirect("/home");
  if (!(await getPendingToken())) redirect("/signin");
  const t = await getT();
  return (
    <AuthScene
      intro={<SceneLine title={t("welcome.title")} body={t("welcome.body")} />}
      card={
        <>
          <SecondStepForm next={typeof next === "string" ? next : undefined} />
          <p className="mt-2 text-center">
            <Link href="/signin" className="inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
              {t("twoStep.code.back")}
            </Link>
          </p>
        </>
      }
    />
  );
}
