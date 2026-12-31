import { getT } from "@/server/i18n";
import { LegalPage } from "../legal-page";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: (await getT())("privacy.legal.privacy") };
}

export default function PrivacyPage() {
  return <LegalPage kind="privacy" />;
}
