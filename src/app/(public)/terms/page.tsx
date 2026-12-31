import { getT } from "@/server/i18n";
import { LegalPage } from "../legal-page";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: (await getT())("privacy.legal.terms") };
}

export default function TermsPage() {
  return <LegalPage kind="terms" />;
}
