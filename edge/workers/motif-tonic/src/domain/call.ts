// The call rules every Motif shares (MOT-0001), as Tonic takes them
// (TON-0002): the template's, with a 4 KiB bound on a Tool's arguments
// (Tonic's Tools take at most a year or a short area name) and the fixed
// Unavailable answer of a Profile that can't be served. Pure. The access decision itself is
// Counterpoint's (D-24); this file maps its answer to a Tool result without
// deciding anything about access.
import type { CounterpointError, ToolManifest, ToolResult } from "@polyphony/counterpoint";

/** The largest arguments a Tonic Tool takes: 4 KiB of UTF-8, checked before anything else. */
export const MAX_ARGS_BYTES = 4 * 1024;

/** The one message every refusal carries: it names no reason, so it is no oracle. */
export const REFUSED = "refused";

export type ParsedArgs<A> = { readonly ok: true; readonly value: A } | { readonly ok: false };

/** What a call came to, for the log line. */
export type Outcome = "ok" | "invalid_arguments" | "not_found" | "refused" | "unavailable" | "internal";

export type CallAnswer = {
  readonly result: ToolResult;
  readonly outcome: Outcome;
  /** Why it was refused (a fixed word or Counterpoint's error type), for the log only. */
  readonly reason: string | null;
  /** The key id of an UnknownKey refusal, when it is a well-formed key id. */
  readonly kid: string | null;
};

const KID_RE = /^[a-z0-9-]{1,32}$/;

export const INVALID_ARGUMENTS: ToolResult = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
export const NOT_FOUND: ToolResult = { kind: "err", code: "not_found", message: "not found" };
export const REFUSAL: ToolResult = { kind: "err", code: "internal", message: REFUSED };
/** The one answer to every storage, pointer, signature, hash or parser failure: it names none of them. */
export const UNAVAILABLE: ToolResult = { kind: "err", code: "unavailable", message: "unavailable" };

/** The UTF-8 length of `s`, a lone surrogate counted as U+FFFD (3 bytes). */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/**
 * Whether a call's inputs can be looked at all: three strings, and arguments
 * within MAX_ARGS_BYTES. Checked before the claims, so it needs none and
 * reveals nothing but the bound.
 */
export function callShapeOk(signedClaims: unknown, tool: unknown, argsJson: unknown): boolean {
  return (
    typeof signedClaims === "string" &&
    typeof tool === "string" &&
    typeof argsJson === "string" &&
    argsJson.length <= MAX_ARGS_BYTES &&
    utf8Length(argsJson) <= MAX_ARGS_BYTES
  );
}

/**
 * The JSON object `argsJson` holds, or undefined: well-formed text, an
 * object (not an array or null), no __proto__ key, no lone surrogate.
 */
export function argsObject(argsJson: string): Readonly<Record<string, unknown>> | undefined {
  if (!argsJson.isWellFormed() || utf8Length(argsJson) > MAX_ARGS_BYTES) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(argsJson);
  } catch {
    return undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (Object.hasOwn(value, "__proto__")) return undefined;
  return value as Record<string, unknown>;
}

/** Whether `tool` is one of the manifest's Tools (only those are named in the log). */
export function isListedTool(manifest: ToolManifest, tool: unknown): tool is string {
  return typeof tool === "string" && manifest.tools.some((t) => t.name === tool);
}

/** A refusal with a fixed reason of the Motif's own (configuration, environment). */
export function refusedFor(reason: string): CallAnswer {
  return { result: REFUSAL, outcome: "refused", reason, kid: null };
}

/** The fixed Unavailable answer; why (and a well-formed key id) go to the log only. */
export function unavailableFor(reason: string, kid: string | null): CallAnswer {
  return { result: UNAVAILABLE, outcome: "unavailable", reason, kid: kid !== null && KID_RE.test(kid) ? kid : null };
}

/** The answer to a call whose shape or arguments are refused. */
export const INVALID: CallAnswer = { result: INVALID_ARGUMENTS, outcome: "invalid_arguments", reason: null, kid: null };

/**
 * A refusal of the claims (verifyClaims) as a Tool result: always the one
 * fixed "refused", whatever the reason, so a caller learns nothing from it.
 * The reason, and an UnknownKey's well-formed key id, go to the log only.
 */
export function claimsRefusal(error: CounterpointError): CallAnswer {
  const kid = error.type === "UnknownKey" && typeof error.detail === "string" && KID_RE.test(error.detail) ? error.detail : null;
  return { result: REFUSAL, outcome: "refused", reason: error.type, kid };
}

/**
 * Counterpoint's refusal of a call whose claims it already verified
 * (authorizeCall). A Tool the manifest doesn't list (UnknownTool, or a name
 * that can't be a Tool name at all) is not_found; every other refusal,
 * ScopeNotGranted included, is the same fixed "refused", so a caller can't
 * tell them apart. Only ever reached with valid claims, so Tool names are
 * no oracle.
 */
export function authorizationRefusal(error: CounterpointError): CallAnswer {
  const notListed = error.type === "UnknownTool" || (error.type === "InvalidName" && error.detail.kind === "ToolName");
  if (notListed) return { result: NOT_FOUND, outcome: "not_found", reason: error.type, kid: null };
  return claimsRefusal(error);
}

/** A Tool's own answer, with the outcome the log records. */
export function toolAnswer(result: ToolResult): CallAnswer {
  return { result, outcome: result.kind === "ok" ? "ok" : result.code, reason: null, kid: null };
}
