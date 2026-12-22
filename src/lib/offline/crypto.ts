// Encryption of the device copy: AES-GCM with a key generated on this device that scripts can use
// but never read out (non-extractable), kept next to the data in IndexedDB.
//
// What that protects against: someone copying the browser's storage as plain text, backup or
// support tools that index files, and leftovers after deletion (once the key is gone, what remains
// on the disk is unreadable).
// What it does NOT protect against: anyone who can use this browser profile on an unlocked device,
// or a script running on this origin. The page can decrypt without a password, so they can too.
// Expiry, sign-out and the small amount of data limit that harm, not the encryption.
export interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

const bytes = (s: string) => new TextEncoder().encode(s);

export function newKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** `name` is authenticated too, so a sealed record can't be passed off as another one. */
export async function seal(key: CryptoKey, name: string, value: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes(name) }, key, bytes(JSON.stringify(value))) };
}

export async function unseal<T>(key: CryptoKey, name: string, s: Sealed): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: s.iv, additionalData: bytes(name) }, key, s.data);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
