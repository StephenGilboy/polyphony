// The shell over the raw WASM bindings (ANT-0002), a thin adapter over the
// shared @polyphony/wasm-runtime (FU-351), which holds the call, the trap
// reset and the string checks. What stays here is antiphon-wasm's own: caps
// from limits() and over-cap answers from oversized(). Plumbing only: no rule.
//
// Every call goes through Runtime.call, which never throws, never logs, and
// turns a trap into Internal after resetting the module. Every string is
// checked before it is copied into WASM: its type, that it is well-formed,
// and its UTF-8 length against the cap Rust gives in limits(); over the
// cap, Rust's own answer comes from oversized(), without the string being
// copied in.
import { type RawCore as SharedRawCore, Runtime as SharedRuntime, checkText, fail as sharedFail, ok as sharedOk, INTERNAL as SHARED_INTERNAL, MALFORMED as SHARED_MALFORMED } from "@polyphony/wasm-runtime";
import type { BindingError as RustError } from "./generated/binding_error.ts";
import type { Limits } from "./generated/limits.ts";

/**
 * Why a call was refused: antiphon-wasm's own error (generated from its
 * JSON Schema), or one of two failures outside Rust: input a TypeScript
 * caller passed that can't reach Rust unchanged (MalformedInput: a wrong
 * type, a lone surrogate), or a failure in the WASM module itself
 * (Internal).
 */
export type AntiphonError = RustError | { type: "MalformedInput" } | { type: "Internal" };

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AntiphonError };

/** What the shell needs of the raw module besides the functions it calls. */
export interface RawCore extends SharedRawCore {
  oversized(entry: string, argument: string): string;
}

export function fail<T>(error: AntiphonError): Result<T> {
  return sharedFail(error);
}

export function ok<T>(value: T): Result<T> {
  return sharedOk(value);
}

export const MALFORMED: AntiphonError = SHARED_MALFORMED;
export const INTERNAL: AntiphonError = SHARED_INTERNAL;

export { utf8Length } from "@polyphony/wasm-runtime";

export class Runtime extends SharedRuntime<Limits, AntiphonError> {
  #raw: RawCore;

  constructor(raw: RawCore) {
    super(raw);
    this.#raw = raw;
  }

  /** Rust's answer for `entry`'s `argument` over its cap. */
  oversized(entry: string, argument: string): AntiphonError {
    const r = this.call<null>(() => this.#raw.oversized(entry, argument));
    return r.ok ? INTERNAL : r.error;
  }

  /**
   * Why `x` can't be passed into WASM as `entry`'s `argument`, or
   * undefined: not a string, not well-formed UTF-16 (a lone surrogate,
   * which encoding would silently replace), or over its cap, which gives
   * Rust's own answer. An argument with no cap fails closed.
   */
  check(x: unknown, entry: string, argument: string): AntiphonError | undefined {
    const cap = this.limits.bytes[entry]?.[argument];
    return checkText(x, cap, () => this.oversized(entry, argument), INTERNAL);
  }
}
