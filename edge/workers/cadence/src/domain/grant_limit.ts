// The per-Grant limit's decision (CAD-0004, D-327). Pure. The key is built
// from the Grant id Fermata vouched for and nothing else; the binding's
// answer, or anything that isn't one, maps to a decision that never passes
// by default.

import type { Answer } from "./errors.ts";

/**
 * The `Retry-After` on a 429, in seconds: the Rate Limiting binding's longest
 * period. A fixed constant (the binding gives no reset time), so the header
 * says nothing about the configured numbers, and a client that waits it out
 * always finds room.
 */
export const RETRY_AFTER_SECONDS = 60;

export type LimitDecision = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number } | { readonly unavailable: true };

/** The limit key for a Grant: `grant:<id>`. */
export function limitKey(grantId: string): string {
  return `grant:${grantId}`;
}

/** The binding's answer as a decision: only a boolean `success` decides; anything else is unavailable. */
export function grantLimitDecision(answer: unknown): LimitDecision {
  if (answer === null || typeof answer !== "object" || Array.isArray(answer)) return { unavailable: true };
  const success = (answer as { success?: unknown }).success;
  if (success === true) return { allowed: true };
  if (success === false) return { allowed: false, retryAfterSeconds: RETRY_AFTER_SECONDS };
  return { unavailable: true };
}

/** The log line's outcome for a limit answer: an event when over, a problem when the limiter can't answer. */
export type LimitOutcome = "limited" | "limit_unavailable";

/** A Grant over its limit (D-327): 429 with a fixed Retry-After, naming no Grant, number or Motif. */
export function tooManyRequests(retryAfterSeconds: number): Answer {
  return { status: 429, headers: { "retry-after": String(retryAfterSeconds) }, rpcError: { code: -32000, message: "Too many requests" }, reason: "grant_limit" };
}
