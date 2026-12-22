/** The workspace page the person wanted, from ?from=. Anything else is ignored. */
export function returnPath(search: string): string | null {
  const from = new URLSearchParams(search).get("from");
  return from && /^\/w\/[a-z0-9-]+(\/[A-Za-z0-9_-]+)*\/?$/.test(from) ? from : null;
}
