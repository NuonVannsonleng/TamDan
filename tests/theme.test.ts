import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asTheme } from "@/lib/theme";

const css = readFileSync("src/app/globals.css", "utf8");
const tokens = (block: string) => Object.fromEntries([...block.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
const light = tokens(css.slice(css.indexOf("@theme {"), css.indexOf(":root {")));
const darkOnly = tokens(css.slice(css.indexOf("@variant dark {")));
const themes: Record<string, Record<string, string>> = { light, dark: { ...light, ...darkOnly } };

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

/** Text on background, as used on the screens. */
const TEXT: [string[], string[]][] = [
  [["ink", "ink-muted", "heading", "brand-700", "brand-800", "danger", "warn", "ok"], ["card", "surface"]],
  [["ink", "ink-muted", "heading", "brand-800"], ["surface-2", "navy-50", "brand-50", "info-50"]],
  [["brand-700"], ["brand-50"]],
  [["heading"], ["navy-100"]],
  [["brand-800"], ["brand-100"]],
  [["ink", "ink-muted", "warn"], ["warn-50"]],
  [["ink", "danger"], ["danger-50"]],
  [["ink", "ok"], ["ok-50"]],
  [["white"], ["action", "action-hover", "danger-solid", "warn-solid", "ok-solid", "navy-900", "navy-800", "navy-700"]],
];

describe.each(Object.keys(themes))("%s theme", (name) => {
  const c = { ...themes[name], white: "#ffffff" } as Record<string, string>;
  it("keeps every text readable (4.5:1)", () => {
    const low = TEXT.flatMap(([fg, bg]) => fg.flatMap((f) => bg.map((b) => ({ pair: `${f} on ${b}`, ratio: contrast(c[f]!, c[b]!) })))).filter((x) => !(x.ratio >= 4.5));
    expect(low).toEqual([]);
  });
  it("keeps outlines, the focus ring and chosen buttons visible (3:1)", () => {
    for (const b of ["card", "surface"]) expect(contrast(c["brand-600"]!, c[b]!), b).toBeGreaterThanOrEqual(3);
  });
});

describe("dark theme", () => {
  it("changes every colour that depends on the background", () => {
    const same = Object.keys(light).filter((k) => !(k in darkOnly));
    expect(same.sort()).toEqual(["brand-400", "cyan"]); // only used on navy, or with navy text
  });
});

describe("saved choice", () => {
  it("accepts light and dark, and treats anything else as the device's setting", () => {
    expect(["light", "dark", "system", "<script>", undefined, null].map(asTheme)).toEqual(["light", "dark", "system", "system", "system", "system"]);
  });
});
