// Shared by the feedback form and the server.
export const FEEDBACK_KINDS = ["problem", "idea", "praise"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const FEEDBACK_MAX = 2000;

/** "/w/my-school/students/3f2…/edit?q=Sok" → "/students/…/edit": the kind of page, never which record or search. */
export function pageOf(path: string): string {
  const parts = path.split(/[?#]/)[0].split("/").filter(Boolean);
  if (parts[0] === "w") parts.splice(0, 2);
  return ("/" + parts.map((p) => (/^[a-z][a-z-]{0,29}$/.test(p) ? p : "…")).join("/")).slice(0, 200);
}

/** The browser and phone or computer. No versions or models: that is enough to repeat a problem. */
export function deviceOf(userAgent: string): string | null {
  if (!userAgent) return null;
  const browser = /Edg/.test(userAgent) ? "Edge" : /SamsungBrowser/.test(userAgent) ? "Samsung Internet" : /Firefox|FxiOS/.test(userAgent) ? "Firefox" : /Chrome|CriOS/.test(userAgent) ? "Chrome" : /Safari/.test(userAgent) ? "Safari" : null;
  const system = /iPhone|iPad/.test(userAgent) ? "iPhone or iPad" : /Android/.test(userAgent) ? "Android" : /Windows/.test(userAgent) ? "Windows" : /Mac OS/.test(userAgent) ? "Mac" : /Linux|CrOS/.test(userAgent) ? "Linux" : null;
  return [browser, system].filter(Boolean).join(", ") || null;
}
