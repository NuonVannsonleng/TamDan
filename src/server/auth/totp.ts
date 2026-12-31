// Codes of authenticator apps: RFC 6238 with the values every app supports (SHA-1, 6 digits, 30 seconds).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const STEP_SECONDS = 30;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** 160 random bits, written the way authenticator apps read them. */
export const newTotpSecret = () => toBase32(randomBytes(20));

export function toBase32(data: Uint8Array): string {
  let bits = "";
  for (const b of data) bits += b.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((x) => BASE32[parseInt(x.padEnd(5, "0"), 2)]).join("");
}
function fromBase32(s: string): Buffer {
  const bits = [...s].map((c) => BASE32.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

export function codeForStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * The time step a code belongs to, or null. One step either way is allowed, for clocks that are a little off.
 * Steps up to lastStep are refused, so a code that was seen can't be used again.
 */
export function matchingStep(secret: string, code: string, lastStep: number, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  let found: number | null = null;
  for (const step of [stepAt(now) - 1, stepAt(now), stepAt(now) + 1])
    if (timingSafeEqual(Buffer.from(codeForStep(secret, step)), Buffer.from(code)) && step > lastStep) found ??= step;
  return found;
}

export function totpUri(secret: string, account: string): string {
  return `otpauth://totp/TamDan:${encodeURIComponent(account)}?secret=${secret}&issuer=TamDan`;
}
