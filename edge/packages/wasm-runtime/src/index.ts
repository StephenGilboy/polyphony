// @polyphony/wasm-runtime (FU-351): the shell over a raw wasm-bindgen
// module, shared by @polyphony/counterpoint and @polyphony/fugue, each of
// which adapts it to its own limits and errors. Plumbing only: no rule, no
// WASM, no dependency.
//
// Every call goes through Runtime.call, which never throws, never logs, and
// turns a trap into Internal after resetting the module (wasm-bindgen's
// --experimental-reset-state-function). Handles made before a reset are
// stale, so long-lived ones are Live values, rebuilt from the inputs they
// were made from. Every string is checked before it is copied into WASM
// (checkText): its type, that it is well-formed, then its UTF-8 length
// against the cap the adapter gives, with the adapter's over-cap answer.

/** Input a caller passed that can't reach Rust unchanged. */
export type MalformedInput = { readonly type: "MalformedInput" };
/** A failure in the WASM module itself. */
export type Internal = { readonly type: "Internal" };

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

/** What the shell needs of the raw module besides the functions it calls. */
export interface RawCore {
  limits(): string;
  __wbg_reset_state(): void;
}

export const MALFORMED: MalformedInput = Object.freeze({ type: "MalformedInput" });
export const INTERNAL: Internal = Object.freeze({ type: "Internal" });

export function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === "object" && !Object.isFrozen(v)) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

export function ok<T, E = never>(value: T): Result<T, E> {
  return Object.freeze({ ok: true, value });
}

export function fail<T, E>(error: E): Result<T, E> {
  return Object.freeze({ ok: false, error: deepFreeze(error) });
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

/**
 * Why `x` can't be copied into WASM, or undefined, checked in this order:
 * not a string, or not well-formed UTF-16 (a lone surrogate, which encoding
 * would silently replace), gives MalformedInput; with no cap (`max`
 * undefined), `noCap` (each adapter chooses: undefined accepts, an error
 * fails closed); over `max` UTF-8 bytes, `overCap(len)` (the adapter's
 * answer, the same value Rust would give), asked only then.
 */
export function checkText<E>(x: unknown, max: number | undefined, overCap: (len: number) => E, noCap: E | undefined): MalformedInput | E | undefined {
  if (typeof x !== "string" || !x.isWellFormed()) return MALFORMED;
  if (max === undefined) return noCap;
  if (x.length * 3 <= max) return undefined;
  const len = utf8Length(x);
  return len <= max ? undefined : overCap(len);
}

export class Live<H> {
  #runtime: { readonly generation: number };
  #build: () => H;
  #handle: H | undefined;
  #generation = -1;

  constructor(runtime: { readonly generation: number }, build: () => H) {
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

/** The shell over one raw module: `L` is its limits(), `E` its errors. */
export class Runtime<L, E> {
  #raw: RawCore;
  #generation = 0;
  readonly limits: L;

  constructor(raw: RawCore) {
    this.#raw = raw;
    this.limits = deepFreeze(JSON.parse(raw.limits()) as L);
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
  call<T>(f: () => string): Result<T, E | Internal> {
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
          return fail(v.error as E);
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
}
