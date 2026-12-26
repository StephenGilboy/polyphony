// The site's own numbers (OVT-0011, D-402): what `site.numbers` shows. Pure.
// The deploy counts them from the commit it deploys and fills SITE_NUMBERS;
// their labels are fixed here, so neither can go stale in a Page's text.

/** One of them: a number, and what it counts. */
export interface SiteNumber {
  readonly value: string;
  readonly label: string;
}

/**
 * Each count, named as the deploy names it (`repoCounts`), and what the page says it counts, in order. In everyday
 * words (D-455), which are shorter than what is counted: merged pull requests, the tests of the Rust crates that hold
 * the rules, and the numbered decisions.
 */
const LABELS = {
  "pull-requests": "changes merged",
  "rust-tests": "automatic tests on the core rules",
  decisions: "decisions written down, with reasons",
} as const;

/** `none` where the deploy counted nothing, such as on a local run; `malformed` shows the same, and is worth a log line. */
export type NumbersResult = { readonly kind: "ok"; readonly numbers: readonly SiteNumber[] } | { readonly kind: "none" } | { readonly kind: "malformed" };

export function parseNumbers(raw: unknown): NumbersResult {
  if (raw === undefined || raw === "") return { kind: "none" };
  let v: unknown;
  try {
    v = typeof raw === "string" ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { kind: "malformed" };
  const counts = new Map<string, unknown>(Object.entries(v));
  const names = Object.keys(LABELS) as (keyof typeof LABELS)[];
  if (counts.size !== names.length) return { kind: "malformed" };
  const numbers: SiteNumber[] = [];
  for (const name of names) {
    const n = counts.get(name);
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) return { kind: "malformed" };
    numbers.push({ value: new Intl.NumberFormat("en-US").format(n), label: LABELS[name] });
  }
  return { kind: "ok", numbers };
}
