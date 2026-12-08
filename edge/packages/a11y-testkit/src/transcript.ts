// The spoken transcript per page and scenario (ACC-0003, acceptance 2): a
// heading line per step, then one phrase per line, LF, no times and no run
// ids, so two runs diff cleanly. Before a transcript is written every phrase
// is scanned for credential shapes (security 5): pages are public, so a hit
// means something is badly wrong. Pure; no IO.

export interface TranscriptStep {
  readonly title: string;
  readonly phrases: readonly string[];
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function renderTranscript(steps: readonly TranscriptStep[]): string {
  return steps.map((s) => [`# ${oneLine(s.title)}`, ...s.phrases.map(oneLine).filter((p) => p !== "")].join("\n") + "\n").join("");
}

/** `<site>.<slug>.<index>.<scenario>.txt`, the same key the results use. */
export function transcriptName(site: string, slug: string, index: number, scenario: string): string {
  return `${site}.${slug}.${index}.${scenario}.txt`;
}

const SHAPES: readonly [string, RegExp][] = [
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ["github-token", /\bgithub_pat_[A-Za-z0-9_]{20,}/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ["pem", /-----BEGIN [A-Z ]*-----/],
];

/** The name of the credential shape in `text`, or null. */
export function credentialShape(text: string): string | null {
  for (const [name, re] of SHAPES) if (re.test(text)) return name;
  return null;
}
