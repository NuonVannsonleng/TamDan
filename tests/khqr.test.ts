import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { khqrValid, makeKhqr } from "@/lib/khqr";
import { qrMatrix } from "@/lib/qr";
import { bakongChecker } from "@/server/services/khqr-provider";

const base = { account: "sunrise_school@test", name: "Sunrise Demo School", city: "Phnom Penh", currency: "USD" as const, amountMinor: 18000, billNumber: "INV-000123", createdAt: 1798000000000, expiresAt: 1798000600000 };

describe("KHQR text", () => {
  it("agrees with the National Bank's published examples", () => {
    for (const qr of [
      "00020101021229180014jonhsmith@nbcq52045999530384054031.05802KH5910Jonh Smith6010Phnom Penh6304C297",
      "00020101021230350009khqr@devb01061234560208Dev Bank5204599953038405406100.505802KH5910Jonh Smith6010PHNOM PENH62430211855122334550311Coffee Shop0709Cashier_19917001316844802622846304009F",
    ])
      expect(khqrValid(qr)).toBe(true);
    // SDK document 2.9, Java: lengths count characters, the checksum and the MD5 count UTF-8 bytes.
    const km =
      "00020101021215311234567812345678ABCDEFGHIJKLMNO29460015john_smith@devb0111855122334550208Dev Bank52041234530311654031005802KH5910John Smith6010PHNOM PENH62670106#123450211855122334550311Coffee Shop0709Cashier_10810Buy coffee64290002km0108ចន ស្មីន0207ភ្នំពេញ993400131745915488053011341013543270006304FD7B";
    expect(khqrValid(km)).toBe(true);
    expect(createHash("md5").update(km).digest("hex")).toBe("9dc0fe3e9ea50b99ddccd47055333ed8");
    expect(khqrValid(km.replace("5403100", "5403900"))).toBe(false);
  });

  it("asks for one exact amount until a given moment", () => {
    const { qr, md5 } = makeKhqr(base);
    expect(qr).toBe("00020101021229230019sunrise_school@test5204599953038405406180.005802KH5919Sunrise Demo School6010Phnom Penh62140110INV-0001239934001317980000000000113179800060000063040348");
    expect(khqrValid(qr)).toBe(true);
    expect(md5).toBe(createHash("md5").update(qr).digest("hex"));
    expect(makeKhqr({ ...base, currency: "KHR", amountMinor: 72_000_000 }).qr).toContain("53031165406720000");
    expect(makeKhqr({ ...base, merchantId: "013345168", bank: "Dev Bank" }).qr).toContain("30480019sunrise_school@test01090133451680208Dev Bank");
  });

  it("refuses what a bank app would refuse", () => {
    for (const bad of [{ name: "x".repeat(26) }, { name: "សាលារៀន" }, { city: "x".repeat(16) }, { name: "" }, { account: "no-bank" }, { amountMinor: 0 }, { currency: "KHR" as const, amountMinor: 12_345 }, { merchantId: "1", bank: "" }])
      expect(() => makeKhqr({ ...base, ...bad })).toThrow();
  });
});

describe("QR drawing", () => {
  // A reader for our own size: undoes the mask and reads the bytes back in order.
  it("holds the text it was given", () => {
    const text = "TamDan 123";
    const m = qrMatrix(text);
    expect(m).toHaveLength(21);
    const mask = [0, 1, 2].reduce((n, i) => n | (Number(m[8][[2, 3, 4][i]] !== [true, false, true][i]) << (2 - i)), 0);
    const flip = [(x: number, y: number) => (x + y) % 2 === 0, (_: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0, (x: number, y: number) => (x + y) % 3 === 0, (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0, (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0][mask];
    const fixed = (x: number, y: number) => (x < 9 && y < 9) || (x > 12 && y < 9) || (x < 9 && y > 12) || x === 6 || y === 6;
    let bits = "";
    for (let right = 20; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < 21; v++)
        for (let j = 0; j < 2; j++) {
          const [x, y] = [right - j, ((right + 1) & 2) === 0 ? 20 - v : v];
          if (!fixed(x, y)) bits += m[y][x] !== flip(x, y) ? "1" : "0";
        }
    }
    expect(bits.slice(0, 4)).toBe("0100");
    expect(parseInt(bits.slice(4, 12), 2)).toBe(text.length);
    expect(String.fromCharCode(...Array.from({ length: text.length }, (_, i) => parseInt(bits.slice(12 + i * 8, 20 + i * 8), 2)))).toBe(text);
  });
});

describe("Bakong's answers", () => {
  const row = { md5: "d60f3db96913029a2af979a1662c1e72", id: "x", currency: "USD", amount_minor: 100, account: "bridge_account@devb", test_paid_at: null };
  const asked: { url: string; init: RequestInit }[] = [];
  const check = (status: number, body: unknown) =>
    bakongChecker("https://bank.example", "secret-token", (async (url: string, init: RequestInit) => {
      asked.push({ url, init });
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }) as unknown as typeof fetch).check(row);
  const ok = { responseCode: 0, responseMessage: "Getting transaction successfully.", data: { hash: "8465d722d7d5065f2886f0a474a4d34dc6a7855355b611836f7b6111228893e9", fromAccountId: "rieu_dhqj_1984@devb", toAccountId: "bridge_account@devb", currency: "USD", amount: 1.0, description: "x" } };

  it("reads the documented success answer", async () => {
    expect(await check(200, ok)).toEqual({ state: "paid", reference: ok.data.hash, to: "bridge_account@devb", from: "rieu_dhqj_1984@devb", currency: "USD", amountMinor: 100 });
    expect(asked[0].url).toBe("https://bank.example/v1/check_transaction_by_md5");
    expect(asked[0].init.body).toBe(JSON.stringify({ md5: row.md5 }));
    expect((asked[0].init.headers as Record<string, string>).Authorization).toBe("Bearer secret-token");
  });
  it("not found and failed mean: not paid yet", async () => {
    expect(await check(200, { data: null, errorCode: 1, responseCode: 1 })).toEqual({ state: "waiting" });
    expect(await check(200, { data: null, errorCode: 3, responseCode: 1 })).toEqual({ state: "waiting" });
  });
  it("anything unclear is never a payment", async () => {
    for (const [status, body] of [[401, {}], [429, {}], [500, "<html>"], [200, "not json"], [200, { responseCode: 1, errorCode: 6 }], [200, { responseCode: 0, data: null }], [200, { ...ok, data: { ...ok.data, amount: "abc" } }], [200, { ...ok, data: { ...ok.data, amount: -5 } }], [200, { ...ok, data: { ...ok.data, currency: "THB" } }], [200, { ...ok, data: { ...ok.data, hash: "" } }]] as const)
      expect((await check(status, body)).state).toBe("unknown");
    const down = bakongChecker("https://bank.example", "t", (async () => Promise.reject(new Error("no network"))) as unknown as typeof fetch);
    expect(await down.check(row)).toEqual({ state: "unknown", problem: "unreachable" });
  });
});
