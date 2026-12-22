"use client";
import { useEffect } from "react";

/** Registers the PWA service worker. It caches public files only (see public/sw.js). */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production" && !location.search.includes("sw=1")) return;
    navigator.serviceWorker
      .register("/sw.js")
      // After a new release, renew the offline page if this device keeps one.
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => reg.active?.postMessage({ type: "refresh-offline-page" }))
      .catch(() => {});
  }, []);
  return null;
}
