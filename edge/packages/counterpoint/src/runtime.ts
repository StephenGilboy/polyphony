// The shell over the raw WASM bindings (CTR-0003), adapted from the shared
// @polyphony/wasm-runtime (FU-351), which holds the call, the trap reset,
// Live handles and the string checks. What stays here is Counterpoint's
// own: its limits and the error Rust gives over each, kept in TypeScript.
// Every call goes through Runtime.call, which never throws, never logs, and
// turns a trap into Internal after resetting the module. Strings are checked
// before they are copied into WASM.
import { INTERNAL, Runtime as SharedRuntime, checkText, fail as sharedFail, MALFORMED as SHARED_MALFORMED, utf8Length } from "@polyphony/wasm-runtime";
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

export type { RawCore } from "@polyphony/wasm-runtime";

export type Limits = {
  readonly max_manifest_bytes: number;
  readonly max_signed_claims_bytes: number;
  readonly max_email_bytes: number;
  readonly max_scope_request_bytes: number;
  readonly max_ui_resource_bytes: number;
  readonly max_access_assertion_bytes: number;
  readonly max_access_keys_bytes: number;
  readonly max_page_blocks_bytes: number;
  readonly max_panel_answer_bytes: number;
  readonly contract_version: string;
  readonly max_failed_codes: number;
  readonly pending_lifetime_secs: number;
  readonly owner_session_secs: number;
  readonly owner_session_idle_secs: number;
  readonly backup_set_size: number;
  readonly backup_code_chars: number;
  readonly inbox_code_chars: number;
  readonly max_inbox_tries: number;
  readonly max_inbox_mails: number;
  readonly max_probe_timeout_ms: number;
  readonly max_input_required_bytes: number;
  readonly max_retry_bytes: number;
  readonly max_call_text_bytes: number;
  readonly max_release_bytes: number;
};

/** Which of Counterpoint's byte limits a string is checked against. */
export type Limit = "manifest" | "claims" | "email" | "scopeRequest" | "uiResource" | "accessAssertion" | "accessKeys" | "pageBlocks" | "inputRequired" | "retry";

const MAX_OF = {
  manifest: "max_manifest_bytes",
  claims: "max_signed_claims_bytes",
  email: "max_email_bytes",
  scopeRequest: "max_scope_request_bytes",
  uiResource: "max_ui_resource_bytes",
  accessAssertion: "max_access_assertion_bytes",
  accessKeys: "max_access_keys_bytes",
  pageBlocks: "max_page_blocks_bytes",
  inputRequired: "max_input_required_bytes",
  retry: "max_retry_bytes",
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
  pageBlocks: "PageBlocksTooLarge",
  inputRequired: "InputRequiredTooLarge",
  retry: "RetryTooLarge",
} as const satisfies Record<Limit, RustError["type"]>;

export function fail<T>(error: CounterpointError): Result<T> {
  return sharedFail(error);
}

export const MALFORMED: CounterpointError = SHARED_MALFORMED;

export { Live, deepFreeze } from "@polyphony/wasm-runtime";

export class Runtime extends SharedRuntime<Limits, CounterpointError> {
  /**
   * Why `x` can't be passed into WASM, or undefined: not a string, not
   * well-formed UTF-16 (a lone surrogate, which encoding would silently
   * replace), or over Counterpoint's byte limit for `limit` (the same value
   * Rust would give). With no limit, a well-formed string is accepted. A
   * named limit whose cap is missing from Rust's limits() fails closed, with
   * that limit's error, as before FU-351.
   */
  check(x: unknown, limit?: Limit): CounterpointError | undefined {
    if (limit === undefined) return checkText<CounterpointError>(x, undefined, () => INTERNAL, undefined);
    const tooLarge = TOO_LARGE[limit];
    const max = this.limits[MAX_OF[limit]] as number | undefined;
    const noCap: CounterpointError | undefined = typeof x === "string" && max === undefined ? { type: tooLarge, detail: { len: utf8Length(x) } } : undefined;
    return checkText<CounterpointError>(x, max, (len) => ({ type: tooLarge, detail: { len } }), noCap);
  }

  /**
   * Why `x` can't be read as a Release file, or undefined: not bytes, or over
   * Counterpoint's byte limit (the error Rust would give). A string is
   * refused, since encoding it need not give back the file's own bytes. A cap
   * missing from Rust's limits() fails closed, as in `check`.
   */
  checkRelease(x: unknown): CounterpointError | undefined {
    if (!(x instanceof Uint8Array)) return MALFORMED;
    const max = this.limits.max_release_bytes as number | undefined;
    return max === undefined || x.length > max ? { type: "ReleaseTooLarge", detail: { len: x.length } } : undefined;
  }
}
