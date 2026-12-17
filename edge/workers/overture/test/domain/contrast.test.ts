// The token stylesheet (acceptance 7, 14; D-88, D-120, D-124): every text,
// control, border and focus pairing, in light and dark, for every accent.
// The pairings are declared by hand; a token no pairing uses fails.
import { readFileSync } from "node:fs";
import { contrastTable, parseTokens, type Pairing } from "@polyphony/a11y-testkit/contrast";
import { describe, expect, it } from "vitest";
import { ACCENTS } from "../../src/domain/pages.ts";

const TOKENS = readFileSync(new URL("../../public/connect/assets/tokens.css", import.meta.url), "utf8");
const SITE = readFileSync(new URL("../../public/connect/assets/overture.css", import.meta.url), "utf8");

export const PAIRINGS: readonly Pairing[] = [
  { fg: "--text", bg: "--page", kind: "text" },
  { fg: "--text", bg: "--raised", kind: "text" },
  { fg: "--muted", bg: "--page", kind: "text" },
  { fg: "--muted", bg: "--raised", kind: "text" },
  { fg: "--accent", bg: "--page", kind: "text" },
  { fg: "--accent", bg: "--raised", kind: "text" },
  { fg: "--on-accent", bg: "--accent", kind: "text" },
  { fg: "--border", bg: "--page", kind: "non-text" },
  { fg: "--border", bg: "--raised", kind: "non-text" },
  { fg: "--accent", bg: "--page", kind: "non-text" },
  { fg: "--accent", bg: "--raised", kind: "non-text" },
  // D-124's two rings: the accent ring outside a ring of the page colour.
  { fg: "--accent", bg: "--page", kind: "focus" },
  { fg: "--accent", bg: "--raised", kind: "focus" },
  // The accent picker's dots (FU-748), each its accent's colour, on the page; the chosen one's ring is --text.
  ...ACCENTS.map((a): Pairing => ({ fg: `--swatch-${a}`, bg: "--page", kind: "non-text" })),
  { fg: "--text", bg: "--page", kind: "non-text" },
];

describe("given the token stylesheet", () => {
  it("then every pairing passes in light and dark for every accent, and no token is unused", () => {
    const { rows, findings } = contrastTable(TOKENS, PAIRINGS);
    expect(findings).toEqual([]);
    expect(new Set(rows.map((r) => r.scheme))).toEqual(new Set(["light", "dark"]));
    expect(new Set(rows.map((r) => r.accent))).toEqual(new Set(["default", ...ACCENTS.slice(1)]));
  });

  it("then it is Darcula in dark and IntelliJ Light in light (D-88), and the accents are the fixed set with indigo the default", () => {
    const sheet = parseTokens(TOKENS);
    expect(sheet.base.light.get("--page")).toBe("#ffffff");
    expect(sheet.base.light.get("--text")).toBe("#080808");
    expect(sheet.base.dark.get("--page")).toBe("#2b2b2b");
    expect(sheet.base.dark.get("--text")).toBe("#a9b7c6");
    expect([...sheet.accents.keys()]).toEqual(ACCENTS.slice(1));
  });

  it("then each accent picker dot is its accent's own colour, in light and dark (FU-748)", () => {
    const sheet = parseTokens(TOKENS);
    for (const scheme of ["light", "dark"] as const) {
      expect(sheet.base[scheme].get("--swatch-indigo")).toBe(sheet.base[scheme].get("--accent"));
      for (const a of ACCENTS.slice(1)) expect(sheet.base[scheme].get(`--swatch-${a}`)).toBe(sheet.accents.get(a)?.[scheme]?.get("--accent"));
    }
  });

  it("then no colour is green (D-88)", () => {
    const sheet = parseTokens(TOKENS);
    const all = [...sheet.base.light.values(), ...sheet.base.dark.values(), ...[...sheet.accents.values()].flatMap((a) => [...(a.light?.values() ?? []), ...(a.dark?.values() ?? [])])];
    for (const hex of all) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max - min < 24) continue; // a grey
      expect(g === max && g - Math.max(r, b) > 16, `${hex} reads as green`).toBe(false);
    }
  });
});

describe("given the site stylesheet", () => {
  it("then it uses only the tokens for colour, sizes type in rem, has no motion and no web font", () => {
    const withoutComments = SITE.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(withoutComments).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    expect(withoutComments).not.toMatch(/\brgb|hsl\(/);
    for (const m of withoutComments.matchAll(/font-size\s*:\s*([^;]+);/g)) expect(m[1]).toMatch(/rem\b|inherit|100%/);
    expect(withoutComments).not.toMatch(/\b(transition|animation)\b/);
    expect(withoutComments).not.toMatch(/@font-face|url\(/);
    expect(withoutComments).toMatch(/ui-monospace/);
    expect(withoutComments).toMatch(/@media \(forced-colors: active\)/);
  });
});
