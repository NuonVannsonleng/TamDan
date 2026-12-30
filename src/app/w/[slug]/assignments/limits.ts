// Upload limits shared by the submit form (browser) and the server action. The service enforces
// the per-file and file-count limits again on the server.
/**
 * Largest request the server accepts: experimental.serverActions.bodySizeLimit in next.config.ts,
 * or less where the host allows less (UPLOAD_LIMIT_MB there).
 */
export const REQUEST_LIMIT_BYTES = Number(process.env.UPLOAD_LIMIT_MB ?? 16) * 1024 * 1024 - 64 * 1024;
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = Math.min(5_000_000, Math.floor(REQUEST_LIMIT_BYTES / 1_000_000) * 1_000_000);
export const ACCEPT_ATTR = ".pdf,.png,.jpg,.jpeg,.docx,.txt";
