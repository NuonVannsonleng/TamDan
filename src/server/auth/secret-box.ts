// Encrypts the few secrets the server must be able to read again, so a copy of the database alone is
// not enough to use them. The key is TAMDAN_SECRET_KEY; losing it means everyone sets up two-step sign-in again.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const MIN_LENGTH = 32;

function key(): Buffer | null {
  const k = process.env.TAMDAN_SECRET_KEY ?? "";
  if (k.length >= MIN_LENGTH) return createHash("sha256").update(k).digest();
  // Local development and tests only: production never falls back to a key that is in the repository.
  return process.env.NODE_ENV === "production" ? null : createHash("sha256").update("tamdan-local-development").digest();
}

export const canKeepSecrets = () => key() !== null;

/** `owner` ties the text to one account: moved to another row, it can't be opened. */
export function seal(text: string, owner: string): string {
  const k = key();
  if (!k) throw new Error("TAMDAN_SECRET_KEY is missing or shorter than 32 characters");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv).setAAD(Buffer.from(owner));
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function open(sealed: string, owner: string): string {
  const k = key();
  if (!k) throw new Error("TAMDAN_SECRET_KEY is missing or shorter than 32 characters");
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1") throw new Error("unknown secret format");
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url")).setAAD(Buffer.from(owner)).setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}
