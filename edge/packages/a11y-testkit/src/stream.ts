// A live chat stream as a real reader's listener heard it (ACC-0003, plan
// Approach 4), counted against D-122: Answering first, each Tool line and
// paragraph exactly once, Answer complete last. Order and count only: timing
// stays with the virtual reader in the gate, on a fake clock. Pure; no IO.

import type { Finding } from "./findings.ts";
import { fold, SR_HELP } from "./speech.ts";
import { type ReaderId, VOCAB } from "./speech-vocab.ts";

export interface Heard {
  /** Milliseconds since the listener started. */
  readonly at: number;
  readonly text: string;
}

export interface StreamWhere {
  readonly reader: ReaderId;
  readonly page: string;
  readonly mode: string;
}

const LABELS: Readonly<Record<ReaderId, string>> = { voiceover: "VoiceOver", nvda: "NVDA", virtual: "the virtual reader" };
/** What a reader can count (plan Approach 4); said in each finding. */
const COUNTS: Readonly<Record<ReaderId, string>> = {
  voiceover: "VoiceOver's listener sees each change of its last phrase, so a phrase said twice back to back counts once",
  nvda: "NVDA's listener sees every speak event",
  virtual: "the virtual reader logs every announcement",
};

/**
 * VoiceOver's listener: reads of its last phrase, kept only when the phrase
 * changes. A baseline (what was said before Enter) is dropped until it
 * changes. A phrase said twice back to back can't show here.
 */
export class ChangeList {
  readonly heard: Heard[] = [];
  #last: string | null;

  constructor(baseline: string | null = null) {
    this.#last = baseline;
  }

  push(text: string, at: number): void {
    if (text === this.#last) return;
    this.#last = text;
    this.heard.push({ at, text });
  }
}

/** Counts each expected phrase, its order, and anything unexpected. */
export function checkStream(heard: readonly Heard[], expected: readonly string[], where: StreamWhere, opts: { readonly timedOut: boolean }): Finding[] {
  const label = LABELS[where.reader];
  const log = heard.map((h) => `${h.at} ms: ${h.text}`).join("; ") || "nothing";
  const f = (rule: string, selector: string, message: string): Finding => ({
    check: "sr",
    page: where.page,
    mode: where.mode,
    rule,
    selector,
    help: SR_HELP,
    message: `${label}: ${message} (${COUNTS[where.reader]}; heard: ${log})`,
  });
  const out: Finding[] = [];
  if (opts.timedOut) out.push(f("stream-timeout", "stream", "the answer had not finished 120 s after Enter"));
  // The reader's own usage hints (exact sentences only) are not the answer's
  // speech; they stay in the heard list above for the record.
  const hints = new Set(VOCAB[where.reader].usageHints.map(fold));
  const counted = heard.filter((h) => !hints.has(fold(h.text)));
  const said = counted.map((h) => fold(h.text)).filter((t) => t !== "");
  const want = expected.map(fold);
  for (const [i, e] of expected.entries()) {
    const n = said.filter((t) => t === want[i]).length;
    if (n !== 1) out.push(f("announce-count", e, n === 0 ? `"${e}" was not heard` : `"${e}" was heard ${n} times, not once`));
  }
  // Order: in the order phrases were first heard, one heard after a phrase
  // that comes later in the answer is out of order.
  let highest = -1;
  const first = new Set<number>();
  for (const t of said) {
    const i = want.indexOf(t);
    if (i === -1 || first.has(i)) continue;
    first.add(i);
    if (i < highest) out.push(f("announce-order", expected[i] ?? t, `"${expected[i] ?? t}" was first heard after a phrase that comes later in the answer`));
    highest = Math.max(highest, i);
  }
  const seen = new Set<string>();
  for (const h of counted) {
    const t = fold(h.text);
    if (t === "" || want.includes(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(f("announce-unexpected", h.text.replace(/\s+/g, " ").trim().slice(0, 120), `"${h.text}" matches nothing the answer should say`));
  }
  return out;
}
