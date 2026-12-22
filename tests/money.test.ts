import { describe, expect, it } from "vitest";
import {
  balanceOf,
  buildInvoiceLines,
  currencyDigits,
  formatMoney,
  formatPercentBp,
  invoiceState,
  minorToDecimal,
  mulDiv,
  overdueOf,
  parseMoney,
  parsePercentBp,
  percentOf,
  splitByShares,
  sumMinor,
} from "@/lib/money";

describe("parsing and formatting", () => {
  it("parses typed amounts exactly", () => {
    expect(parseMoney("1,250.50", "USD")).toBe(125050);
    expect(parseMoney(" 300 ", "USD")).toBe(30000);
    expect(parseMoney("0.1", "USD")).toBe(10);
    expect(parseMoney("19.99", "USD")).toBe(1999);
    expect(parseMoney("៥០.២៥", "USD")).toBe(5025);
    expect(parseMoney("1500", "JPY")).toBe(1500);
  });
  it("refuses ambiguous, negative and over-precise amounts", () => {
    for (const bad of ["", "-5", "1,5", "1.234,50", "12.345", "1e3", "abc", "1,2345", "$5", "5."]) expect(parseMoney(bad, "USD")).toBeNull();
    expect(parseMoney("1.5", "JPY")).toBeNull();
    expect(parseMoney("99999999999999999", "USD")).toBeNull();
  });
  it("formats with the currency named", () => {
    expect(formatMoney(125050, "USD")).toBe("USD 1,250.50");
    expect(formatMoney(-5, "USD")).toBe("−USD 0.05");
    expect(formatMoney(100000000, "KHR")).toBe("KHR 1,000,000");
    expect(formatMoney(150, "KHR")).toBe("KHR 1.50");
    expect(minorToDecimal(7, "USD")).toBe("0.07");
    expect(minorToDecimal(1500, "JPY")).toBe("1500");
    expect(currencyDigits("KWD")).toBe(3);
  });
  it("round-trips decimals", () => {
    for (const n of [0, 1, 99, 100, 101, 123456789]) expect(parseMoney(minorToDecimal(n, "USD"), "USD")).toBe(n);
  });
});

describe("arithmetic", () => {
  it("never accepts fractions of a minor unit", () => {
    expect(() => sumMinor([0.5])).toThrow();
    expect(() => minorToDecimal(1.5, "USD")).toThrow();
  });
  it("rounds half away from zero with integers", () => {
    expect(percentOf(1005, 5000)).toBe(503);
    expect(percentOf(-1005, 5000)).toBe(-503);
    expect(mulDiv(1, 1, 3)).toBe(0);
    expect(mulDiv(2, 1, 3)).toBe(1);
    expect(percentOf(9_000_000_000_000, 10_000)).toBe(9_000_000_000_000);
  });
  it("splits without losing a cent", () => {
    expect(splitByShares(10000, [3334, 3333, 3333])).toEqual([3334, 3333, 3333]);
    expect(splitByShares(100, [3334, 3333, 3333])).toEqual([34, 33, 33]);
    expect(splitByShares(1, [5000, 5000])).toEqual([1, 0]);
    expect(splitByShares(0, [10000])).toEqual([0]);
    for (const t of [1, 7, 99, 12345, 1_000_001]) expect(sumMinor(splitByShares(t, [2500, 1700, 5800]))).toBe(t);
    expect(() => splitByShares(100, [5000])).toThrow();
  });
  it("parses percentages to basis points", () => {
    expect(parsePercentBp("12.5")).toBe(1250);
    expect(parsePercentBp("100%")).toBe(10000);
    expect(parsePercentBp("100.01")).toBeNull();
    expect(parsePercentBp("1.234")).toBeNull();
    expect(formatPercentBp(1250)).toBe("12.5%");
    expect(formatPercentBp(1000)).toBe("10%");
    expect(formatPercentBp(10000)).toBe("100%");
  });
});

describe("invoice lines", () => {
  const items = [
    { description: "Tuition", amountMinor: 100000, scholarshipApplies: true },
    { description: "Books", amountMinor: 5000, scholarshipApplies: false },
  ];
  const pct = (id: string, bp: number) => ({ awardId: id, name: id, kind: "percent" as const, percentBp: bp, amountMinor: null, currency: null });
  const fixed = (id: string, amt: number, cur = "USD") => ({ awardId: id, name: id, kind: "fixed" as const, percentBp: null, amountMinor: amt, currency: cur });
  it("applies scholarships only to eligible charges", () => {
    const r = buildInvoiceLines(items, [pct("a", 5000)], "USD");
    expect(r.totalMinor).toBe(55000);
    expect(r.lines.at(-1)).toMatchObject({ kind: "scholarship", amountMinor: -50000, awardId: "a" });
  });
  it("adds awards on the original amount and caps them at the eligible charges", () => {
    expect(buildInvoiceLines(items, [pct("a", 5000), pct("b", 1000)], "USD").totalMinor).toBe(45000);
    const capped = buildInvoiceLines(items, [pct("a", 8000), fixed("b", 50000), fixed("c", 100)], "USD");
    expect(capped.totalMinor).toBe(5000);
    expect(capped.lines.filter((l) => l.kind === "scholarship").map((l) => l.amountMinor)).toEqual([-80000, -20000]);
  });
  it("skips fixed awards in another currency and reports them", () => {
    expect(buildInvoiceLines(items, [fixed("k", 100, "KHR")], "USD")).toMatchObject({ totalMinor: 105000, skippedAwardIds: ["k"] });
  });
});

describe("balances", () => {
  const b = (paid: number, credits = 0, charges = 0) => ({ totalMinor: 30000, chargesMinor: charges, creditsMinor: credits, paidMinor: paid });
  const plan = [
    { dueDate: "2026-09-01", amountMinor: 10000 },
    { dueDate: "2026-12-01", amountMinor: 10000 },
    { dueDate: "2027-03-01", amountMinor: 10000 },
  ];
  it("computes what is owed", () => {
    expect(balanceOf(b(12000, 3000, 500))).toBe(15500);
  });
  it("counts only instalments past their due date as overdue", () => {
    expect(overdueOf(b(0), plan, "2026-12-01")).toBe(10000);
    expect(overdueOf(b(0), plan, "2026-12-02")).toBe(20000);
    expect(overdueOf(b(15000), plan, "2026-12-02")).toBe(5000);
    expect(overdueOf(b(25000), plan, "2026-12-02")).toBe(0);
    // An extra charge is due at once, but money already paid covers it first.
    expect(overdueOf(b(0, 0, 700), plan, "2026-08-01")).toBe(700);
    expect(overdueOf(b(30000, 0, 700), plan, "2026-08-01")).toBe(0);
    expect(overdueOf(b(30000, 0, 700), plan, "2027-03-02")).toBe(700);
  });
  it("names the state", () => {
    expect(invoiceState("issued", b(0))).toBe("unpaid");
    expect(invoiceState("issued", b(1))).toBe("partly_paid");
    expect(invoiceState("issued", b(30000))).toBe("paid");
    expect(invoiceState("void", b(0))).toBe("void");
  });
});
