// The contrast table (D-121 layer 1): WCAG 2.x relative luminance and
// contrast ratio, and every hand-declared pairing checked in light and dark
// for every accent in the token stylesheet. Pure, no IO.

import { WCAG, type Finding } from "./findings.ts";
import { effectiveTokens, parseTokens, type Scheme } from "./tokens.ts";

export { parseTokens } from "./tokens.ts";

/** text 4.5:1; large-text and non-text 3:1 (1.4.3, 1.4.11); focus 3:1 (2.4.13, 1.4.11, D-124). */
export type PairingKind = "text" | "large-text" | "non-text" | "focus";

export interface Pairing {
  readonly fg: string;
  readonly bg: string;
  readonly kind: PairingKind;
}

export const THRESHOLD: Readonly<Record<PairingKind, number>> = {
  text: 4.5,
  "large-text": 3,
  "non-text": 3,
  focus: 3,
};

export interface ContrastRow extends Pairing {
  readonly scheme: Scheme;
  /** "default" for the :root values, otherwise the data-accent name. */
  readonly accent: string;
  readonly fgColour: string;
  readonly bgColour: string;
  readonly ratio: number;
  readonly required: number;
  readonly pass: boolean;
}

function channels(hex: string): [number, number, number] {
  const h = hex.replace(/^#/, "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`not a hex colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** WCAG 2.x relative luminance of an sRGB colour given as 0-255 channels. */
export function luminanceOf(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function relativeLuminance(hex: string): number {
  return luminanceOf(...channels(hex));
}

export function ratioOfLuminances(a: number, b: number): number {
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** The contrast ratio, never rounded: 4.49 fails 4.5. */
export function contrastRatio(a: string, b: string): number {
  return ratioOfLuminances(relativeLuminance(a), relativeLuminance(b));
}

export function contrastTable(tokensCss: string, pairings: readonly Pairing[]): { rows: ContrastRow[]; findings: Finding[] } {
  const sheet = parseTokens(tokensCss);
  const findings: Finding[] = [...sheet.findings];
  const rows: ContrastRow[] = [];
  const used = new Set(pairings.flatMap((p) => [p.fg, p.bg]));
  for (const name of sheet.names) {
    if (!used.has(name)) {
      findings.push({ check: "contrast", page: "", mode: "", rule: "unused-token", selector: name, help: WCAG.contrastMinimum, message: `${name} is in the stylesheet but no pairing uses it` });
    }
  }
  const defined = new Set(sheet.names);
  const undefinedNames = [...used].filter((n) => !defined.has(n));
  for (const name of undefinedNames) {
    findings.push({ check: "contrast", page: "", mode: "", rule: "undefined-token", selector: name, help: WCAG.contrastMinimum, message: `a pairing names ${name}, which the stylesheet does not define` });
  }
  if (undefinedNames.length > 0) return { rows, findings };

  const accents: (string | null)[] = [null, ...sheet.accents.keys()];
  for (const scheme of ["light", "dark"] as const) {
    for (const accent of accents) {
      // An accent without this scheme is already a finding; its rows would
      // only repeat it.
      if (accent !== null && !sheet.accents.get(accent)?.[scheme]) continue;
      const tokens = effectiveTokens(sheet, scheme, accent);
      for (const p of pairings) {
        const fgColour = tokens.get(p.fg);
        const bgColour = tokens.get(p.bg);
        if (fgColour === undefined || bgColour === undefined) continue;
        const ratio = contrastRatio(fgColour, bgColour);
        const required = THRESHOLD[p.kind];
        const row: ContrastRow = { ...p, scheme, accent: accent ?? "default", fgColour, bgColour, ratio, required, pass: ratio >= required };
        rows.push(row);
        if (!row.pass) {
          findings.push({
            check: "contrast",
            page: "",
            mode: `${scheme} ${row.accent}`,
            rule: `contrast-${p.kind}`,
            selector: `${p.fg} on ${p.bg}`,
            help: p.kind === "text" || p.kind === "large-text" ? WCAG.contrastMinimum : p.kind === "focus" ? WCAG.focusAppearance : WCAG.nonTextContrast,
            message: `${fgColour} on ${bgColour} is ${ratio.toFixed(2)}:1, needs ${required}:1`,
          });
        }
      }
    }
  }
  return { rows, findings };
}
