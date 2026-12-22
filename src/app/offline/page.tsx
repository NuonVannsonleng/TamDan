// The page the service worker keeps for use without a connection (public/sw.js).
// It is public and must stay free of personal data: the service worker fetches it without cookies,
// and everything about a person comes from the encrypted device copy after the page has opened.
// Don't add server data, dynamic imports or images: only files named in this HTML are kept.
import type { Metadata } from "next";
import { OfflineApp } from "./offline-app";

export const metadata: Metadata = { title: "Offline registers", robots: { index: false, follow: false } };

export default function OfflinePage() {
  // public/sw.js looks for this attribute, so a Wi-Fi sign-in page is never kept by mistake.
  return (
    <div data-offline-page="1">
      <OfflineApp />
    </div>
  );
}
