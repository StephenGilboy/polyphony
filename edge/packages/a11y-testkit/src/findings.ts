// The one finding shape every check returns (D-121): which check, on which
// page, in which mode, which rule, where, and where to read about it.
// Pure data, no IO.

export interface Finding {
  /** The check that found it: axe, walk, focus, reflow, text, targets, motion, registry, network, contrast, markup. */
  readonly check: string;
  /** The registry path, or "" for a stylesheet or a whole site. */
  readonly page: string;
  /** The mode it ran in, for example "chromium light 320 indigo". */
  readonly mode: string;
  /** The rule's id within its check. */
  readonly rule: string;
  /** A CSS selector or token pair that locates it. */
  readonly selector: string;
  /** A link to the rule's documentation. */
  readonly help: string;
  /** A short human sentence. */
  readonly message: string;
}

/** The name a fixture expects, `check:rule`. */
export function findingName(f: Pick<Finding, "check" | "rule">): string {
  return `${f.check}:${f.rule}`;
}

/** What a fixture expects of one finding, `check:rule on <page> at <selector>` (the mode left out: it varies by engine). */
export function findingKey(f: Pick<Finding, "check" | "rule" | "page" | "selector">): string {
  return `${findingName(f)} on ${f.page || "(site)"} at ${f.selector}`;
}

/** One line per finding, for a failing test's message. */
export function describeFindings(findings: readonly Finding[]): string {
  return findings
    .map((f) => `${findingName(f)} on ${f.page || "(site)"} [${f.mode}] at ${f.selector}: ${f.message} (${f.help})`)
    .join("\n");
}

export const WCAG = {
  contrastMinimum: "https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html",
  nonTextContrast: "https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html",
  focusAppearance: "https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html",
  focusVisible: "https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html",
  focusNotObscured: "https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html",
  focusOrder: "https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html",
  noKeyboardTrap: "https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html",
  bypassBlocks: "https://www.w3.org/WAI/WCAG22/Understanding/bypass-blocks.html",
  pageTitled: "https://www.w3.org/WAI/WCAG22/Understanding/page-titled.html",
  languageOfPage: "https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html",
  reflow: "https://www.w3.org/WAI/WCAG22/Understanding/reflow.html",
  textSpacing: "https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html",
  resizeText: "https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html",
  targetSize: "https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html",
  animation: "https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html",
} as const;

/** D-121's own rules, which have no WCAG page of their own. */
export const TESTKIT_HELP = "development/backlog/stories/ACC-0001-a11y-testkit.md";
