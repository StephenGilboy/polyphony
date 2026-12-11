// The shell over the raw WASM bindings (FUG-0002), adapted from the shared
// @polyphony/wasm-runtime (FU-351, which replaced the copy of
// @polyphony/counterpoint's runtime this file was), which holds the call,
// the trap reset, Live handles and the string checks. What stays here is
// fugue-wasm's own: caps from limits(), over-cap answers from oversized(),
// and the missing-over-cap and item-count rules. Plumbing only: no rule.
//
// Every call goes through Runtime.call, which never throws, never logs, and
// turns a trap into Internal after resetting the module. Every string is
// checked before it is copied into WASM: its type, that it is well-formed,
// and its UTF-8 length against the cap Rust gives in limits(); over the
// cap, Rust's own answer comes from oversized(), without the string being
// copied in.
import { type RawCore as SharedRawCore, Runtime as SharedRuntime, checkText, fail as sharedFail, ok as sharedOk, INTERNAL as SHARED_INTERNAL, MALFORMED as SHARED_MALFORMED, utf8Length } from "@polyphony/wasm-runtime";
import type { BindingError as RustError } from "./generated/binding_error.ts";
import type { Limits } from "./generated/limits.ts";

/**
 * Why a call was refused: fugue-wasm's own error (generated from its JSON
 * Schema), or one of two failures outside Rust: input a TypeScript caller
 * passed that can't reach Rust unchanged (MalformedInput: a wrong type, a
 * lone surrogate, a handle this package didn't make or already used), or a
 * failure in the WASM module itself (Internal).
 */
export type BindingError = RustError | { type: "MalformedInput" } | { type: "Internal" };

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: BindingError };

/** What the shell needs of the raw module besides the functions it calls. */
export interface RawCore extends SharedRawCore {
  oversized(entry: string, argument: string): string;
}

export function fail<T>(error: BindingError): Result<T> {
  return sharedFail(error);
}

export function ok<T>(value: T): Result<T> {
  return sharedOk(value);
}

export const MALFORMED: BindingError = SHARED_MALFORMED;
export const INTERNAL: BindingError = SHARED_INTERNAL;

export { Live, deepFreeze, utf8Length } from "@polyphony/wasm-runtime";

export class Runtime extends SharedRuntime<Limits, BindingError> {
  #raw: RawCore;

  constructor(raw: RawCore) {
    super(raw);
    this.#raw = raw;
  }

  /** Rust's answer for `entry`'s `argument` over its cap. */
  oversized(entry: string, argument: string): BindingError {
    const r = this.call<null>(() => this.#raw.oversized(entry, argument));
    return r.ok ? INTERNAL : r.error;
  }

  #cap(entry: string, argument: string): number | undefined {
    const caps = this.limits.bytes[entry];
    return caps === undefined ? undefined : caps[argument];
  }

  /**
   * Why `x` can't be passed into WASM as `entry`'s `argument`, or
   * undefined: not a string, not well-formed UTF-16 (a lone surrogate,
   * which encoding would silently replace), or over its cap, which gives
   * Rust's own answer. An argument with no cap fails closed.
   */
  check(x: unknown, entry: string, argument: string): BindingError | undefined {
    return checkText(x, this.#cap(entry, argument), () => this.oversized(entry, argument), INTERNAL);
  }

  /**
   * A model output or cursor: Rust passes one over its cap as missing, so
   * it isn't copied in at all. Undefined in, undefined out.
   */
  orMissing(x: unknown, entry: string, argument: string): Result<string | undefined> {
    if (x === undefined) return ok(undefined);
    if (typeof x !== "string" || !x.isWellFormed()) return fail(MALFORMED);
    const max = this.#cap(entry, argument);
    const missing = this.limits.missing_over_cap[entry]?.includes(argument) === true;
    if (max === undefined || !missing) return fail(INTERNAL);
    return ok(x.length * 3 <= max || utf8Length(x) <= max ? x : undefined);
  }

  /** Why an array of `n` items can't be `entry`'s `argument`, or undefined. */
  items(n: number, entry: string, argument: string): BindingError | undefined {
    const caps = this.limits.items[entry];
    const max = caps === undefined ? undefined : caps[argument];
    if (max === undefined) return INTERNAL;
    return n <= max ? undefined : this.oversized(entry, argument);
  }
}
