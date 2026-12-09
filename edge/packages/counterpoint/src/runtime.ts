// The shell over the raw WASM bindings (CTR-0003): every call goes through
// Runtime.call, which never throws, never logs, and turns a trap into
// Internal after resetting the module (wasm-bindgen's
// --experimental-reset-state-function). Handles made before a reset are
// stale, so long-lived ones are Live values, rebuilt from the inputs they
// were made from. Strings are checked before they are copied into WASM.
import type { CounterpointError as RustError } from "./generated/counterpoint_error.ts";

/**
 * Why a call was refused: Counterpoint's own error (generated from its JSON
 * Schema), or one of two failures outside Rust: input a TypeScript caller
 * passed that can't reach Rust unchanged (MalformedInput: a wrong type, a
 * lone surrogate, an object verifyClaims didn't make), a Subject pepper not
 * in its one spelling (InvalidSubjectPepper: checked in TypeScript, since the
 * pepper never enters WASM, D-241), or a failure in the WASM module itself
 * (Internal).
 */
export type CounterpointError = RustError | { type: "MalformedInput" } | { type: "InvalidSubjectPepper" } | { type: "Internal" };

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: CounterpointError };

/** What the shell needs of the raw module besides the functions it calls. */
export interface RawCore {
  limits(): string;
  __wbg_reset_state(): void;
}

export type Limits = {
  readonly max_manifest_bytes: number;
  readonly max_signed_claims_bytes: number;
  readonly max_email_bytes: number;
  readonly max_scope_request_bytes: number;
  readonly max_ui_resource_bytes: number;
  readonly max_access_assertion_bytes: number;
  readonly max_access_keys_bytes: number;
  readonly contract_version: string;
};

/** Which of Counterpoint's byte limits a string is checked against. */
export type Limit = "manifest" | "claims" | "email" | "scopeRequest" | "uiResource" | "accessAssertion" | "accessKeys";

const MAX_OF = {
  manifest: "max_manifest_bytes",
  claims: "max_signed_claims_bytes",
  email: "max_email_bytes",
  scopeRequest: "max_scope_request_bytes",
  uiResource: "max_ui_resource_bytes",
  accessAssertion: "max_access_assertion_bytes",
  accessKeys: "max_access_keys_bytes",
} as const satisfies Record<Limit, keyof Limits>;

/** The error Rust gives for each limit, so TypeScript gives the same. */
const TOO_LARGE = {
  manifest: "ManifestTooLarge",
  claims: "ClaimsTooLarge",
  email: "EmailTooLong",
  scopeRequest: "ScopeRequestTooLarge",
  uiResource: "UiResourceTooLarge",
  accessAssertion: "AccessAssertionTooLarge",
  accessKeys: "AccessKeysTooLarge",
} as const satisfies Record<Limit, RustError["type"]>;

export function fail<T>(error: CounterpointError): Result<T> {
  return Object.freeze({ ok: false, error: Object.freeze(error) });
}

export const MALFORMED: CounterpointError = Object.freeze({ type: "MalformedInput" });
const INTERNAL: CounterpointError = Object.freeze({ type: "Internal" });

export function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === "object" && !Object.isFrozen(v)) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

/** UTF-8 length of a well-formed string, counted without copying it. */
function utf8Length(s: string): number {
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
          return fail(deepFreeze(v.error as CounterpointError));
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

  /**
   * Why `x` can't be passed into WASM, or undefined: not a string, not
   * well-formed UTF-16 (a lone surrogate, which encoding would silently
   * replace), or over Counterpoint's byte limit for `limit` (the same value
   * Rust would give).
   */
  check(x: unknown, limit?: Limit): CounterpointError | undefined {
    if (typeof x !== "string" || !x.isWellFormed()) return MALFORMED;
    if (limit === undefined) return undefined;
    const max = this.limits[MAX_OF[limit]];
    if (x.length * 3 <= max) return undefined;
    const len = utf8Length(x);
    if (len <= max) return undefined;
    return { type: TOO_LARGE[limit], detail: { len } };
  }
}
