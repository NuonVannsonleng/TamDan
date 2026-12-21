// Upload limits shared by the submit form (browser) and the server action. The service enforces
// the per-file and file-count limits again on the server.
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 5_000_000;
export const ACCEPT_ATTR = ".pdf,.png,.jpg,.jpeg,.docx,.txt";
/**
 * Largest request the server action accepts (next.config.ts experimental.serverActions.bodySizeLimit,
 * currently "16mb", which fits 3 files of 5 MB). Keep in step with that setting.
 */
export const REQUEST_LIMIT_BYTES = 16 * 1024 * 1024 - 64 * 1024;
