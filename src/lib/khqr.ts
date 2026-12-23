// KHQR codes, following the National Bank of Cambodia's KHQR guideline 1.4 and SDK document 2.9.
// The text is a list of fields: two digits for the field, two for its length in characters, the value.
// Checked against the official examples in tests/khqr.test.ts.
import { createHash } from "node:crypto";
import { BAKONG_ACCOUNT } from "./khqr-account";
import { minorToDecimal } from "./money";

export const KHQR_CURRENCIES = { USD: "840", KHR: "116" } as const;
export type KhqrCurrency = keyof typeof KHQR_CURRENCIES;
export const isKhqrCurrency = (c: string): c is KhqrCurrency => c in KHQR_CURRENCIES;

export const KHQR_LIMITS = { account: 32, name: 25, city: 15, merchantId: 32, bank: 32, bill: 25 } as const;

/**
 * Latin letters, digits and signs only. The bank's iPhone software computes another checksum than its
 * Java, C# and JavaScript software when a code holds Khmer letters (compare the examples in the SDK
 * document), so such a code could be refused on some phones.
 */
export const KHQR_TEXT = /^[\x20-\x7e]+$/;

function field(id: string, value: string, max: number): string {
  if (!KHQR_TEXT.test(value) || value.length > max) throw new Error(`KHQR field ${id}: ${value.length} characters, allowed 1 to ${max}`);
  return id + String(value.length).padStart(2, "0") + value;
}

/** CRC-16/CCITT-FALSE over the UTF-8 text. */
export function khqrChecksum(text: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
export const khqrValid = (qr: string) => /6304[0-9A-F]{4}$/.test(qr) && khqrChecksum(qr.slice(0, -4)) === qr.slice(-4);

export interface KhqrInput {
  account: string;
  /** Corporate merchants have both; without them the account itself is the merchant. */
  merchantId?: string | null;
  bank?: string | null;
  name: string;
  city: string;
  currency: KhqrCurrency;
  amountMinor: number;
  billNumber: string;
  createdAt: number;
  expiresAt: number;
}

/** A code for one exact amount that stops working at `expiresAt`, and the MD5 Bakong knows it by. */
export function makeKhqr(d: KhqrInput): { qr: string; md5: string } {
  if (!BAKONG_ACCOUNT.test(d.account)) throw new Error("KHQR account must look like name@bank");
  if (d.amountMinor <= 0) throw new Error("KHQR amount must be positive");
  const corporate = !!d.merchantId;
  const receiver =
    field("00", d.account, KHQR_LIMITS.account) + (corporate ? field("01", d.merchantId!, KHQR_LIMITS.merchantId) + field("02", d.bank ?? "", KHQR_LIMITS.bank) : "");
  // Riel has no coins: "10000". Dollars: "25.50".
  const decimal = minorToDecimal(d.amountMinor, d.currency);
  if (d.currency === "KHR" && !decimal.endsWith(".00")) throw new Error("KHQR in riel needs a whole amount");
  const body =
    field("00", "01", 2) +
    field("01", "12", 2) +
    field(corporate ? "30" : "29", receiver, 99) +
    field("52", "5999", 4) +
    field("53", KHQR_CURRENCIES[d.currency], 3) +
    field("54", d.currency === "KHR" ? decimal.slice(0, -3) : decimal, 13) +
    field("58", "KH", 2) +
    field("59", d.name, KHQR_LIMITS.name) +
    field("60", d.city, KHQR_LIMITS.city) +
    field("62", field("01", d.billNumber, KHQR_LIMITS.bill), 99) +
    field("99", field("00", String(d.createdAt), 13) + field("01", String(d.expiresAt), 13), 99) +
    "6304";
  const qr = body + khqrChecksum(body);
  return { qr, md5: createHash("md5").update(qr).digest("hex") };
}
