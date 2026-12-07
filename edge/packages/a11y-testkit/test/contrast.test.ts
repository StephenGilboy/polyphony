// Acceptance: "Given a token stylesheet and its contrast table, then every
// pairing is checked in light and dark for every accent (text 4.5:1, large
// text and non-text 3:1, focus indicator per D-124); pairings are declared by
// hand and the token list is read from the stylesheet, so a colour token no
// pairing uses fails."
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, contrastTable, type Pairing } from "../src/contrast.ts";
import { fixturePairings } from "../fixtures/pairings.ts";

const TOKENS = `
:root { --bg: #ffffff; --fg: #080808; --accent: #3a3ab8; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #2b2b2b; --fg: #a9b7c6; --accent: #a5a5ff; }
}
:root[data-accent="orange"] { --accent: #a14a00; }
@media (prefers-color-scheme: dark) {
  :root[data-accent="orange"] { --accent: #ffa64d; }
}
`;

const PAIRS: readonly Pairing[] = [
  { fg: "--fg", bg: "--bg", kind: "text" },
  { fg: "--accent", bg: "--bg", kind: "text" },
  { fg: "--accent", bg: "--bg", kind: "focus" },
];

const names = (fs: readonly { rule: string }[]) => fs.map((f) => f.rule).sort();

describe("contrast ratio, as WCAG 2.x defines it", () => {
  it("given black on white, then the ratio is 21", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 6);
  });
  it("given the same colour twice, then the ratio is 1", () => {
    expect(contrastRatio("#777777", "#777777")).toBe(1);
  });
  it("given #767676 on white, then it just passes 4.5 and #777777 just fails (no rounding up)", () => {
    expect(contrastRatio("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#777777", "#ffffff")).toBeLessThan(4.5);
  });
  it("given a short hex colour, then it reads like the long form", () => {
    expect(contrastRatio("#fff", "#000")).toBeCloseTo(21, 6);
  });
});

describe("a token stylesheet", () => {
  it("given light, dark and an accent, then every pairing is checked in both schemes for every accent", () => {
    const { rows, findings } = contrastTable(TOKENS, PAIRS);
    expect(findings).toEqual([]);
    // 3 pairings x 2 schemes x 2 accents (the default and orange)
    expect(rows).toHaveLength(12);
    const orangeDark = rows.find((r) => r.accent === "orange" && r.scheme === "dark" && r.fg === "--accent" && r.kind === "focus");
    expect(orangeDark?.fgColour).toBe("#ffa64d");
    expect(orangeDark?.bgColour).toBe("#2b2b2b");
    const defaultLight = rows.find((r) => r.accent === "default" && r.scheme === "light" && r.fg === "--fg");
    expect(defaultLight?.fgColour).toBe("#080808");
  });

  it("given a colour token no pairing uses, then the table fails naming it", () => {
    const { findings } = contrastTable(TOKENS.replace("--accent: #3a3ab8;", "--accent: #3a3ab8; --unused: #123456;"), PAIRS);
    expect(names(findings)).toEqual(["unused-token"]);
    expect(findings[0]?.selector).toContain("--unused");
  });

  it("given a pairing that names a token the stylesheet lacks, then it fails", () => {
    const { findings } = contrastTable(TOKENS, [...PAIRS, { fg: "--missing", bg: "--bg", kind: "text" }]);
    expect(names(findings)).toEqual(["undefined-token"]);
  });

  it("given a colour token that is not hex, then it fails (fail closed)", () => {
    const { findings } = contrastTable(TOKENS.replace("--fg: #080808;", "--fg: rgb(8 8 8);"), PAIRS);
    expect(names(findings)).toContain("not-hex");
  });

  it("given an accent defined for light only, then it fails naming the missing scheme", () => {
    const css = TOKENS.replace(/@media \(prefers-color-scheme: dark\) \{\n  :root\[data-accent="orange"\][^}]*\}\n\}/, "");
    const { findings } = contrastTable(css, PAIRS);
    expect(names(findings)).toEqual(["accent-missing-scheme"]);
    expect(findings[0]?.selector).toContain("orange");
  });

  it("given a block the reader does not model (prefers-contrast: more, FU-210), then it fails rather than skip it", () => {
    const { findings } = contrastTable(`${TOKENS}\n@media (prefers-contrast: more) { :root { --accent: #000080; } }`, PAIRS);
    expect(names(findings)).toEqual(["unmodelled"]);
  });

  it("given any other rule in the token stylesheet, then it fails", () => {
    const { findings } = contrastTable(`${TOKENS}\nbody { color: var(--fg); }`, PAIRS);
    expect(names(findings)).toEqual(["unmodelled"]);
  });
});

describe("each pairing kind's threshold", () => {
  const css = (fg: string, bg: string) => `:root { --a: ${fg}; --b: ${bg}; }\n@media (prefers-color-scheme: dark) { :root { --a: ${fg}; --b: ${bg}; } }`;
  // #767676 on white is 4.54:1; #949494 on white is 3.03:1; #959595 on white is 2.99:1.
  it("text needs 4.5:1", () => {
    expect(names(contrastTable(css("#767676", "#ffffff"), [{ fg: "--a", bg: "--b", kind: "text" }]).findings)).toEqual([]);
    expect(names(contrastTable(css("#949494", "#ffffff"), [{ fg: "--a", bg: "--b", kind: "text" }]).findings)).toEqual(["contrast-text", "contrast-text"]);
  });
  it("large text needs 3:1", () => {
    expect(names(contrastTable(css("#949494", "#ffffff"), [{ fg: "--a", bg: "--b", kind: "large-text" }]).findings)).toEqual([]);
    expect(names(contrastTable(css("#959595", "#ffffff"), [{ fg: "--a", bg: "--b", kind: "large-text" }]).findings)).toEqual(["contrast-large-text", "contrast-large-text"]);
  });
  it("non-text needs 3:1", () => {
    expect(names(contrastTable(css("#949494", "#ffffff"), [{ fg: "--a", bg: "--b", kind: "non-text" }]).findings)).toEqual([]);
    expect(names(contrastTable(css("#959595", "#ffffff"), [{ fg: "--a", bg: "--b", kind: "non-text" }]).findings)).toEqual(["contrast-non-text", "contrast-non-text"]);
  });
  it("the focus indicator (D-124) needs 3:1 for its accent ring against the inner page-colour ring and every surface it sits on", () => {
    const two = `:root { --ring: #949494; --page: #ffffff; --surface: #f0f0f0; }\n@media (prefers-color-scheme: dark) { :root { --ring: #949494; --page: #ffffff; --surface: #f0f0f0; } }`;
    const focus: Pairing[] = [
      { fg: "--ring", bg: "--page", kind: "focus" },
      { fg: "--ring", bg: "--surface", kind: "focus" },
    ];
    const { findings } = contrastTable(two, focus);
    // #949494 on #f0f0f0 is under 3:1, so the surface row fails in both schemes
    expect(findings.map((f) => `${f.rule} ${f.selector}`)).toEqual([
      "contrast-focus --ring on --surface",
      "contrast-focus --ring on --surface",
    ]);
  });
});

describe("the fixture token stylesheet", () => {
  it("given the fixtures' tokens and their hand-declared pairings, then every row passes and every token is used", () => {
    const css = readFileSync(new URL("../fixtures/assets/tokens.css", import.meta.url), "utf8");
    const { rows, findings } = contrastTable(css, fixturePairings);
    expect(findings).toEqual([]);
    const accents = new Set(rows.map((r) => r.accent));
    expect(accents.size).toBeGreaterThanOrEqual(5);
    expect(rows).toHaveLength(fixturePairings.length * 2 * accents.size);
  });
});
