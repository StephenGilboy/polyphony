// The daily cap's decisions (OVT-0005 PR 2, D-29, D-13). Pure; ChatGuard
// runs them inside one Durable Object call, so checking and counting are
// one atomic step. Before every model call the shell reserves a true upper
// bound on that call's tokens: the UTF-8 bytes of everything sent (NFC
// text, so the bytes the tokenizer sees), a margin per message and per call
// for the chat template's own text, plus max_completion_tokens. Every
// callable model uses a byte-level BPE tokenizer (models.ts), where each
// token covers at least one byte, so the bound holds whatever the language.
// A reservation that doesn't fit is refused; after the call it is settled
// to the usage reported, or kept whole when no usable figure is reported.
import type { Cap } from "./limits.ts";

/** Tokens allowed for the chat template's text around one message (role markers, separators). */
export const MESSAGE_MARGIN = 32;
/** Tokens allowed for the template's own text around a whole call (headers, the Tool preamble). */
export const CALL_MARGIN = 1024;

const encoder = new TextEncoder();

/** The UTF-8 byte length of `s` after NFC, an upper bound on its tokens under a byte-level tokenizer. */
export function utf8Bytes(s: string): number {
  return encoder.encode(s.normalize("NFC")).byteLength;
}

/** An upper bound on the input tokens of a call that sends `texts` as `messages` messages. */
export function inputBound(texts: readonly string[], messages: number): number {
  let n = CALL_MARGIN + MESSAGE_MARGIN * messages;
  for (const t of texts) n += utf8Bytes(t);
  return n;
}

/** Today's use of one model's cap. */
export interface Used {
  readonly requests: number;
  readonly tokens: number;
}

/** Whether one more request reserving `tokens` fits under `cap`, given what is `used` (reservations included). */
export function fits(used: Used, cap: Cap, tokens: number): boolean {
  return used.requests + 1 <= cap.requests && used.tokens + tokens <= cap.tokens;
}

/** What settling a reservation of `reserved` tokens changes the count by: the reported `used` in full, or nothing (the reservation stays whole) when none was reported. */
export function settleDelta(reserved: number, used: number | null): number {
  return used === null ? 0 : used - reserved;
}

/** The reported usage when it is usable: a whole number of tokens, 1 or more. Anything else, 0 included, counts as not reported. */
export function reportedUsage(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
}

/** The UTC day of Unix second `now`, as YYYY-MM-DD: the cap's day. */
export function capDay(now: number): string {
  return new Date(now * 1000).toISOString().slice(0, 10);
}
