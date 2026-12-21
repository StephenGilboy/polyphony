// How Cadence answers a refusal (CAD-0002; D-196, FU-141, FU-322). Pure.
// Every access decision is Counterpoint's (D-24): this file only maps its
// answer to HTTP and JSON-RPC, and every client-facing text is fixed, so no
// answer echoes input or tells two refusals apart that D-196 makes one.
import type { CounterpointError } from "@polyphony/counterpoint";
import { insufficientScopeChallenge, missingTokenChallenge, refusedTokenChallenge } from "./auth/challenge.ts";

/** An HTTP answer Cadence gives itself, with a JSON-RPC error body when the request had an id. */
export type Answer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** The JSON-RPC error, or null for a plain JSON error body. */
  readonly rpcError: { readonly code: number; readonly message: string } | null;
  /** The plain error word, for a body without JSON-RPC (and the log). */
  readonly reason: string;
};

/** JSON-RPC codes Cadence uses. */
export const RPC = {
  parseError: -32700,
  invalidRequest: -32600,
  invalidParams: -32602,
  internal: -32603,
  /** MCP 2026-07-28: an Mcp-Method or Mcp-Name header that disagrees with the body. */
  headerMismatch: -32020,
} as const;

/** The one answer to a Tool the caller can't call by name: unknown, unlisted, or private and not held (D-196). */
export const UNKNOWN_TOOL: Answer = { status: 200, headers: {}, rpcError: { code: RPC.invalidParams, message: "Unknown tool" }, reason: "unknown_tool" };

export const HEADER_MISMATCH: Answer = { status: 400, headers: {}, rpcError: { code: RPC.headerMismatch, message: "Header mismatch" }, reason: "header_mismatch" };

export const INTERNAL: Answer = { status: 500, headers: {}, rpcError: { code: RPC.internal, message: "Internal error" }, reason: "internal" };

/**
 * The Tool call result for a Motif that is Offline, Disabled, absent from the
 * snapshot or held back by this isolate's breaker (CAD-0007, D-60): one fixed
 * text, naming no state, reason, threshold or probe detail (security 8).
 */
export const MOTIF_UNAVAILABLE_RESULT = Object.freeze({ content: [{ type: "text" as const, text: "This tool is temporarily unavailable." }], isError: true as const });

/** Whether Counterpoint's call check said the registry can't be trusted (no snapshot, or one too old): a 503 for every name and token (CAD-0007). */
export function registryUnavailable(error: CounterpointError): boolean {
  return error.type === "RegistryUnavailable" || error.type === "LockedDown";
}

/** A plain refusal Cadence gives before a body is read (classification, Access, configuration, authentication). */
export function plain(status: number, reason: string, headers: Readonly<Record<string, string>> = {}): Answer {
  return { status, headers, rpcError: null, reason };
}

/**
 * The 401 for a request that presented no token: where the metadata is and
 * the Scopes basic use needs, with no error code (RFC 6750 §3.1, CAD-0003).
 */
export function missingToken(metadataUrl: string, scopes: readonly string[]): Answer {
  return plain(401, "no_token", { "www-authenticate": missingTokenChallenge(metadataUrl, scopes) });
}

/**
 * The 401 for a token that was refused, whatever the reason (malformed,
 * never valid, expired, revoked, another resource's): one answer, so none
 * of those can be told apart (CAD-0003). The log's reason is the same word.
 */
export function refusedToken(metadataUrl: string): Answer {
  return plain(401, "invalid_token", { "www-authenticate": refusedTokenChallenge(metadataUrl) });
}

/**
 * Counterpoint's refusal of a Tool call (checkCall) as Cadence's answer,
 * once registryUnavailable and MotifUnavailable are handled:
 * - ScopeNotGranted (a Public Scope the token lacks): 403 with
 *   `WWW-Authenticate: Bearer error="insufficient_scope", scope="<scope>",
 *   resource_metadata="<url>"`, the Scope being Counterpoint's own
 *   canonical name (CAD-0003 adds the metadata URL);
 * - UnknownTool, a Tool name that can't be one, or a Motif no binding has:
 *   the one unknown-Tool error, never naming the Tool;
 * - anything else (a malformed call context) is internal.
 */
export function callRefusal(error: CounterpointError, metadataUrl: string): Answer {
  if (error.type === "ScopeNotGranted" && typeof error.detail === "string" && /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(error.detail)) {
    return {
      status: 403,
      headers: { "www-authenticate": insufficientScopeChallenge(metadataUrl, error.detail) },
      rpcError: { code: RPC.invalidRequest, message: "insufficient_scope" },
      reason: "insufficient_scope",
    };
  }
  if (error.type === "UnknownTool") return UNKNOWN_TOOL;
  if (error.type === "InvalidName" && error.detail.kind === "ToolName") return UNKNOWN_TOOL;
  return INTERNAL;
}
