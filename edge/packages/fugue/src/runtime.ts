// Copied from @polyphony/counterpoint's src/runtime.ts (CTR-0003) and adapted
// to fugue-wasm's limits and errors (FUG-0002, drift 5). FU-351 extracts one
// shared runtime once CTR-0007 and CTR-0008 merge. Plumbing only: no rule.
//
// The shell over the raw WASM bindings: every call goes through
// Runtime.call, which never throws, never logs, and turns a trap into
// Internal after resetting the module (wasm-bindgen's
// --experimental-reset-state-function). Handles made before a reset are
// stale, so long-lived ones are Live values, rebuilt from the inputs they
// were made from. Every string is checked before it is copied into WASM:
// its type, that it is well-formed, and its UTF-8 length against the cap
// Rust gives in limits(); over the cap, Rust's own answer comes from
// oversized(), without the string being copied in.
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
export interface RawCore {
  limits(): string;
  oversized(entry: string, argument: string): string;
  __wbg_reset_state(): void;
}

export function fail<T>(error: BindingError): Result<T> {
  return Object.freeze({ ok: false, error: deepFreeze(error) });
}

export function ok<T>(value: T): Result<T> {
  return Object.freeze({ ok: true, value });
}

export const MALFORMED: BindingError = Object.freeze({ type: "MalformedInput" });
export const INTERNAL: BindingError = Object.freeze({ type: "Internal" });

export function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === "object" && !Object.isFrozen(v)) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

/** UTF-8 length of a well-formed string, counted without copying it. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i += 1;
    } else n += 3;
  }
  return n;
}

export class Live<H> {
  #runtime: Runtime;
  #build: () => H;
  #handle: H | undefined;
  #generation = -1;

  constructor(runtime: Runtime, build: () => H) {
    this.#runtime = runtime;
    this.#build = build;
  }

  /** The handle, rebuilt first if the module was reset since it was made. */
  get(): H {
    if (this.#handle === undefined || this.#generation !== this.#runtime.generation) {
      this.#generation = this.#runtime.generation;
      this.#handle = this.#build();
    }
    return this.#handle;
  }
}

export class Runtime {
  #raw: RawCore;
  #generation = 0;
  readonly limits: Limits;

  constructor(raw: RawCore) {
    this.#raw = raw;
    this.limits = deepFreeze(JSON.parse(raw.limits()) as Limits);
  }

  get generation(): number {
    return this.#generation;
  }

  live<H>(build: () => H): Live<H> {
    return new Live(this, build);
  }

  /**
   * Runs one raw call and reads its envelope. A throw (a trap, a stale
   * handle) resets the module and gives Internal; an answer that isn't an
   * envelope gives Internal. Never re-throws and never logs.
   */
  call<T>(f: () => string): Result<T> {
    let text: string;
    try {
      text = f();
    } catch {
      this.#reset();
      return fail(INTERNAL);
    }
    try {
      const v = JSON.parse(text) as { ok?: unknown; value?: unknown; error?: { type?: unknown } };
      if (v !== null && typeof v === "object") {
        if (v.ok === true && "value" in v) return Object.freeze({ ok: true, value: deepFreeze(v.value as T) });
        if (v.ok === false && v.error !== null && typeof v.error === "object" && typeof v.error.type === "string") {
          return fail(v.error as BindingError);
        }
      }
    } catch {
      // Not JSON: falls through to Internal.
    }
    return fail(INTERNAL);
  }

  #reset(): void {
    try {
      this.#raw.__wbg_reset_state();
    } catch {
      // A failed reset leaves the next call to fail closed with Internal.
    }
    this.#generation += 1;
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
    if (typeof x !== "string" || !x.isWellFormed()) return MALFORMED;
    const max = this.#cap(entry, argument);
    if (max === undefined) return INTERNAL;
    if (x.length * 3 <= max || utf8Length(x) <= max) return undefined;
    return this.oversized(entry, argument);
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
