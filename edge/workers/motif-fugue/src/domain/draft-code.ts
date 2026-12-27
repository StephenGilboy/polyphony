// The draft code (FUG-0019, D-463). Pure: the random number is an argument.
import { LINK_SECS } from "./draft-link.ts";

/** How long a code stays out of use after the last draft that had it, in seconds: twice as long as a draft link lives. */
export const CODE_REST_SECS = 2 * LINK_SECS;

/** How many codes one write tries before it gives up. With half of all codes in use, five miss once in 32 writes. */
export const CODE_TRIES = 5;

/** The code for the random 32-bit number `n`: four digits. */
export function draftCode(n: number): string {
  return String(n % 10_000).padStart(4, "0");
}
