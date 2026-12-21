// The chat's limits and per-model daily caps (OVT-0005 PR 2, D-83, D-29).
// Pure. Every number comes from the CHAT deploy variable (D-06: never in
// the repo); this module only says which numbers there must be and what
// range is sound, so a typo can't open the chat wide. Anything missing or
// out of range makes CHAT malformed, and every chat route unavailable.
import { CALLABLE_CODES, PARKED_CODES } from "./models.ts";

export interface ChatLimits {
  /** Characters (code points, after NFC) one message may hold; longer is refused. */
  readonly messageChars: number;
  /** Entries of history passed to the model; older ones are dropped. */
  readonly historyTurns: number;
  /** Characters of history in all; the oldest entries are dropped until it fits. */
  readonly historyChars: number;
  /** Characters of one Tool result the model sees; the rest is cut (PR 4). */
  readonly toolResultChars: number;
  /** Tool calls one turn may make (PR 3, PR 4). */
  readonly toolCalls: number;
  /** max_completion_tokens for each model call. */
  readonly outputTokens: number;
}

export interface Cap {
  readonly requests: number;
  readonly tokens: number;
}

/** Each callable model's daily cap, by code word. */
export type Caps = Readonly<Record<string, Cap>>;

/** The sound range of each limit; the deploy variable picks a number inside it (OVT-0007). */
const RANGES = {
  message_chars: [1, 8_000],
  history_turns: [0, 50],
  history_chars: [0, 64_000],
  tool_result_chars: [1, 32_000],
  tool_calls: [0, 8],
  output_tokens: [16, 8_192],
} as const;

const CAP_RANGES = { requests: [0, 1_000_000], tokens: [0, 1_000_000_000] } as const;

function inRange(v: unknown, [min, max]: readonly [number, number]): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
}

function exactly(o: unknown, keys: readonly string[]): o is Record<string, unknown> {
  if (o === null || typeof o !== "object" || Array.isArray(o)) return false;
  return Object.keys(o).sort().join(",") === [...keys].sort().join(",");
}

/** CHAT's `limits` object, or null when any key is missing, extra or out of range. */
export function parseLimits(o: unknown): ChatLimits | null {
  if (!exactly(o, Object.keys(RANGES))) return null;
  for (const [k, range] of Object.entries(RANGES)) if (!inRange(o[k], range)) return null;
  const n = (k: keyof typeof RANGES) => o[k] as number;
  return { messageChars: n("message_chars"), historyTurns: n("history_turns"), historyChars: n("history_chars"), toolResultChars: n("tool_result_chars"), toolCalls: n("tool_calls"), outputTokens: n("output_tokens") };
}

/** CHAT's `caps` object (the callable models' caps only), or null unless it names exactly the callable models, and any parked ones, each with sound requests and tokens. */
export function parseCaps(o: unknown): Caps | null {
  // Exactly the callable models, plus any parked model's cap (FU-829): checked like the others, then dropped.
  if (o === null || typeof o !== "object" || Array.isArray(o)) return null;
  const parked = PARKED_CODES.filter((code) => Object.hasOwn(o, code));
  if (!exactly(o, [...CALLABLE_CODES, ...parked])) return null;
  const out: Record<string, Cap> = {};
  for (const code of [...CALLABLE_CODES, ...parked]) {
    const c = (o as Record<string, unknown>)[code];
    if (!exactly(c, ["requests", "tokens"]) || !inRange(c["requests"], CAP_RANGES.requests) || !inRange(c["tokens"], CAP_RANGES.tokens)) return null;
    if (CALLABLE_CODES.includes(code)) out[code] = { requests: c["requests"], tokens: c["tokens"] };
  }
  return out;
}

/** A string's length in code points, the unit every character limit counts. */
export function codePoints(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}
