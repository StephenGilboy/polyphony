// The call rules every Motif shares (MOT-0001, KIT-0002). Pure. The access
// decision itself is Counterpoint's (D-24); this file maps its answer to a
// Tool result without deciding anything about access.
import { type AnyToolResult, type CounterpointError, type LoggableKid, type ToolManifest, type ToolResult, loggableKid } from "@polyphony/counterpoint";

/** The largest arguments a Tool takes: 64 KiB of UTF-8 (structural, like Counterpoint's manifest bound). */
export const MAX_ARGS_BYTES = 64 * 1024;

/** A Motif's own bounds, in bytes of UTF-8: for every Tool, and for the Tools that need another. */
export type ArgBytes = { readonly every: number; readonly tools?: Readonly<Record<string, number>> };

/**
 * The bound for `tool`'s arguments. Read before the claims, with whatever
 * name the caller sent, so only the Motif's own entries count: not a name
 * every object has. Tool names are public (the manifest), so it reveals nothing.
 */
export function maxArgsBytes(bounds: ArgBytes | undefined, tool: unknown): number {
  if (bounds === undefined) return MAX_ARGS_BYTES;
  const { every, tools } = bounds;
  return typeof tool === "string" && tools !== undefined && Object.hasOwn(tools, tool) ? (tools[tool] as number) : every;
}

/** The one message every refusal carries: it names no reason, so it is no oracle. */
export const REFUSED = "refused";

export type ParsedArgs<A> = { readonly ok: true; readonly value: A } | { readonly ok: false };

/** What a call came to, for the log line. */
export type Outcome = "ok" | "invalid_arguments" | "not_found" | "refused" | "unavailable" | "internal";

export type CallAnswer<R extends AnyToolResult = ToolResult> = {
  readonly result: R;
  readonly outcome: Outcome;
  /** Why it was refused (a fixed word or Counterpoint's error type), for the log only. */
  readonly reason: string | null;
  /** The key id of an UnknownKey refusal, when it is a well-formed key id. */
  readonly kid: LoggableKid | null;
};

export const INVALID_ARGUMENTS: ToolResult = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
export const NOT_FOUND: ToolResult = { kind: "err", code: "not_found", message: "not found" };
export const REFUSAL: ToolResult = { kind: "err", code: "internal", message: REFUSED };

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
 * within `max` bytes. Checked before the claims, so it needs none and
 * reveals nothing but the bound.
 */
export function callShapeOk(signedClaims: unknown, tool: unknown, argsJson: unknown, max: number = MAX_ARGS_BYTES): boolean {
  return (
    typeof signedClaims === "string" &&
    typeof tool === "string" &&
    typeof argsJson === "string" &&
    argsJson.length <= max &&
    utf8Length(argsJson) <= max
  );
}

/**
 * The JSON object `argsJson` holds, or undefined: well-formed text within
 * `max` bytes, an object (not an array or null), no __proto__ key, no lone
 * surrogate.
 */
export function argsObject(argsJson: string, max: number = MAX_ARGS_BYTES): Readonly<Record<string, unknown>> | undefined {
  if (!argsJson.isWellFormed() || utf8Length(argsJson) > max) return undefined;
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

/** The names of the Tools a manifest lists. What isn't a list, or has no name, is left out: Counterpoint refuses such a manifest, and its call still needs a log line. */
export function listedTools(manifest: ToolManifest | null | undefined): string[] {
  const tools: unknown = manifest?.tools;
  if (!Array.isArray(tools)) return [];
  return tools.map((t: { readonly name?: unknown } | null | undefined) => t?.name).filter((n) => typeof n === "string");
}

/** Whether `tool` is one of the manifest's Tools (only those are named in the log). */
export function isListedTool(manifest: ToolManifest, tool: unknown): tool is string {
  return typeof tool === "string" && listedTools(manifest).includes(tool);
}

/** A refusal with a fixed reason of the Motif's own (configuration, environment). */
export function refusedFor(reason: string): CallAnswer {
  return { result: REFUSAL, outcome: "refused", reason, kid: null };
}

/** The answer to a call whose shape or arguments are refused. */
export const INVALID: CallAnswer = { result: INVALID_ARGUMENTS, outcome: "invalid_arguments", reason: null, kid: null };

/**
 * A refusal of the claims (verifyClaims) as a Tool result: always the one
 * fixed "refused", whatever the reason, so a caller learns nothing from it.
 * The reason, and an UnknownKey's well-formed key id, go to the log only.
 */
export function claimsRefusal(error: CounterpointError): CallAnswer {
  const kid = error.type === "UnknownKey" ? loggableKid(error.detail) : null;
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

/** A Tool's own answer, with the outcome the log records. A form it asks is an ok call. */
export function toolAnswer<R extends AnyToolResult>(result: R): CallAnswer<R> {
  return { result, outcome: result.kind === "ok" || result.kind === "input_required" ? "ok" : result.code, reason: null, kid: null };
}
