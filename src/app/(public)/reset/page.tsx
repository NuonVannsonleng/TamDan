import { PublicShell } from "@/components/brand";
import { Alert, Card } from "@/components/ui";
import { getT } from "@/server/i18n";
import { ResetForm } from "../forms";

export const metadata = { title: "New password" };

export default async function Reset({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const t = await getT();
  return (
    <PublicShell>
      <h1 className="mb-6 text-2xl font-semibold text-navy-900">{t("auth.resetTitle")}</h1>
      {token ? (
        <Card className="p-5">
          <ResetForm token={token} />
        </Card>
      ) : (
        <Alert tone="error">{t("error.tokenInvalid")}</Alert>
      )}
    </PublicShell>
  );
}
