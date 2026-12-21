// Typed application errors. Server actions convert these to { ok:false, error } results;
// messages are i18n keys so the browser shows them in the user's language.
export type ErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "validation"
  | "conflict"
  | "rate_limited"
  | "unverified";

export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    public messageKey: string,
    public fields?: Record<string, string>,
    public data?: Record<string, unknown>,
  ) {
    super(messageKey);
  }
}

export const forbidden = (key = "error.forbidden") => new AppError("forbidden", key);
export const notFound = (key = "error.notFound") => new AppError("not_found", key);
export const conflict = (key: string, data?: Record<string, unknown>) => new AppError("conflict", key, undefined, data);
export const invalid = (fields: Record<string, string>, key = "error.validation") => new AppError("validation", key, fields);

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; fields?: Record<string, string>; data?: Record<string, unknown> } };

/** Map a Zod error to field -> i18n key. */
export function zodFields(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const k = i.path.map(String).join(".") || "_";
    // Keep our own message keys ("v.required", "attendance.error.reasonRequired"); Zod's built-in
    // English messages contain spaces and are replaced by the generic key.
    if (!out[k]) out[k] = /^[a-z]+(\.[A-Za-z0-9_]+)+$/.test(i.message) ? i.message : "v.invalid";
  }
  return out;
}

export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const err = e as { code?: string; constraint?: string; message?: string };
  if (err?.code !== "23505") return false;
  return !constraint || err.constraint === constraint || (err.message ?? "").includes(constraint);
}
