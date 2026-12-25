// What a model call says it used, as the evals count it (OVT-0014). The
// budget is the only spending limit of a live run, so a report is believed
// only when it is whole and its figures agree. Otherwise the cost is unknown:
// the call's whole bound stays held, and a turn's cost can't be judged.

type Figures = readonly [prompt: unknown, completion: unknown, total: unknown];

function figuresOf(raw: unknown): Figures {
  const usage = raw !== null && typeof raw === "object" ? (raw as { readonly usage?: unknown }).usage : undefined;
  const u = (usage !== null && typeof usage === "object" ? usage : {}) as Record<string, unknown>;
  return [u["prompt_tokens"], u["completion_tokens"], u["total_tokens"]];
}

const isUsed = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/** The tokens `raw` reports: its total, when both parts are there and add up to it, each above 0. Anything else is null, not reported. */
export function reportedTokens(raw: unknown): number | null {
  const [prompt, completion, total] = figuresOf(raw);
  return isUsed(prompt) && isUsed(completion) && isUsed(total) && total === prompt + completion ? total : null;
}

/**
 * What the budget settles a call to. A report that isn't believed settles
 * nothing, but one that holds a figure past `bound` still ends the run, as a
 * sound one would: the bound may be wrong.
 */
export function settledTokens(raw: unknown, bound: number): number | null {
  const reported = reportedTokens(raw);
  if (reported !== null) return reported;
  const figures = figuresOf(raw).filter((v) => typeof v === "number" && v > 0) as number[];
  const [prompt, completion] = figuresOf(raw);
  const sum = typeof prompt === "number" && typeof completion === "number" ? prompt + completion : 0;
  return Math.max(sum, ...figures) > bound ? bound + 1 : null;
}
