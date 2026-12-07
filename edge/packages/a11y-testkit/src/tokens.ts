// A strict reader for the token stylesheet convention (D-88, D-121), pure:
//   :root { --name: #hex; ... }                                   light
//   @media (prefers-color-scheme: dark) { :root { ... } }         dark
//   :root[data-accent="<name>"] { ... }                           an accent, light
//   @media (prefers-color-scheme: dark) { :root[data-accent="<name>"] { ... } }
// Every declaration is a colour token and must be hex. Anything else (another
// selector, another media query such as prefers-contrast: more (FU-210), a
// property that is not a custom property) is a finding: the reader fails
// closed rather than skip what it doesn't model.

import { TESTKIT_HELP, type Finding } from "./findings.ts";

export type Scheme = "light" | "dark";
export type TokenMap = ReadonlyMap<string, string>;

export interface TokenSheet {
  readonly base: Readonly<Record<Scheme, TokenMap>>;
  readonly accents: ReadonlyMap<string, Partial<Record<Scheme, TokenMap>>>;
  /** Every token name defined anywhere, in order of first appearance. */
  readonly names: readonly string[];
  readonly findings: readonly Finding[];
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/;
const ROOT = /^:root$/;
const ACCENT = /^:root\[data-accent="([a-z][a-z0-9-]*)"\]$/;
const DARK = /^@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)$/;

interface Block {
  readonly prelude: string;
  readonly body: string;
}

function finding(rule: string, selector: string, message: string): Finding {
  return { check: "contrast", page: "", mode: "", rule, selector, help: TESTKIT_HELP, message };
}

/** Splits CSS text into top-level `prelude { body }` blocks; null if braces don't balance. */
function blocks(css: string): Block[] | null {
  const out: Block[] = [];
  let depth = 0;
  let start = 0;
  let open = -1;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") {
      if (depth === 0) open = i;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth < 0) return null;
      if (depth === 0) {
        out.push({ prelude: css.slice(start, open).trim(), body: css.slice(open + 1, i) });
        start = i + 1;
      }
    }
  }
  if (depth !== 0 || css.slice(start).trim() !== "") return null;
  return out;
}

export function parseTokens(cssText: string): TokenSheet {
  const findings: Finding[] = [];
  const base: Record<Scheme, Map<string, string>> = { light: new Map(), dark: new Map() };
  const accents = new Map<string, Partial<Record<Scheme, Map<string, string>>>>();
  const names: string[] = [];
  const css = cssText.replace(/\/\*[\s\S]*?\*\//g, "");

  const declarations = (body: string, target: Map<string, string>, where: string) => {
    for (const raw of body.split(";")) {
      const decl = raw.trim();
      if (decl === "") continue;
      const m = /^(--[a-z0-9-]+)\s*:\s*(.+)$/i.exec(decl);
      if (!m || m[1] === undefined || m[2] === undefined) {
        findings.push(finding("unmodelled", `${where} ${decl}`, "only custom properties belong in the token stylesheet"));
        continue;
      }
      const name = m[1];
      const value = m[2].trim().toLowerCase();
      if (!HEX.test(value)) {
        findings.push(finding("not-hex", `${where} ${name}`, `colour tokens must be hex, not ${value}`));
        continue;
      }
      if (!names.includes(name)) names.push(name);
      target.set(name, value);
    }
  };

  const rule = (prelude: string, body: string, scheme: Scheme, where: string) => {
    if (ROOT.test(prelude)) {
      declarations(body, base[scheme], `${where}:root`);
      return;
    }
    const accent = ACCENT.exec(prelude)?.[1];
    if (accent !== undefined) {
      const entry = accents.get(accent) ?? {};
      const map = entry[scheme] ?? new Map<string, string>();
      entry[scheme] = map;
      accents.set(accent, entry);
      declarations(body, map, `${where}${prelude}`);
      return;
    }
    findings.push(finding("unmodelled", `${where}${prelude}`, "the token reader models only :root and :root[data-accent] blocks"));
  };

  const top = blocks(css);
  if (top === null) {
    return { base, accents, names, findings: [finding("unmodelled", "(stylesheet)", "unbalanced braces")] };
  }
  for (const b of top) {
    if (b.prelude.startsWith("@")) {
      if (!DARK.test(b.prelude)) {
        findings.push(finding("unmodelled", b.prelude, "the token reader models only @media (prefers-color-scheme: dark) (FU-210)"));
        continue;
      }
      const inner = blocks(b.body);
      if (inner === null) {
        findings.push(finding("unmodelled", b.prelude, "unbalanced braces"));
        continue;
      }
      for (const r of inner) rule(r.prelude, r.body, "dark", "dark ");
    } else {
      rule(b.prelude, b.body, "light", "");
    }
  }
  for (const [name, entry] of accents) {
    for (const scheme of ["light", "dark"] as const) {
      if (!entry[scheme]) findings.push(finding("accent-missing-scheme", `accent ${name} (${scheme})`, `accent ${name} has no ${scheme} block`));
    }
  }
  return { base, accents, names, findings };
}

/** The colours in effect for a scheme and accent, as the cascade gives them. */
export function effectiveTokens(sheet: TokenSheet, scheme: Scheme, accent: string | null): Map<string, string> {
  const out = new Map(sheet.base.light);
  const layer = (m: TokenMap | undefined) => m?.forEach((v, k) => out.set(k, v));
  const a = accent === null ? undefined : sheet.accents.get(accent);
  if (scheme === "dark") layer(sheet.base.dark);
  // :root[data-accent] outranks :root, so an accent's light block also
  // applies in dark unless its dark block overrides it.
  layer(a?.light);
  if (scheme === "dark") layer(a?.dark);
  return out;
}
