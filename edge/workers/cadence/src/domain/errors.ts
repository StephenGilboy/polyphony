// How Cadence answers a refusal (CAD-0002; D-196, FU-141, FU-322). Pure.
// Every access decision is Counterpoint's (D-24): this file only maps its
// answer to HTTP and JSON-RPC, and every client-facing text is fixed, so no
// answer echoes input or tells two refusals apart that D-196 makes one.
import type { CounterpointError } from "@polyphony/counterpoint";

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

/** A plain refusal Cadence gives before a body is read (classification, Access, configuration, authentication). */
export function plain(status: number, reason: string, headers: Readonly<Record<string, string>> = {}): Answer {
  return { status, headers, rpcError: null, reason };
}

/** The bearer challenge for a missing or refused token. CAD-0003 adds resource_metadata when it serves the metadata. */
export const UNAUTHORIZED: Answer = plain(401, "unauthorized", { "www-authenticate": "Bearer" });

/**
 * Counterpoint's refusal of a Tool call (claimsForCall) as Cadence's answer:
 * - ScopeNotGranted (a Public Scope the token lacks): 403 with
 *   `WWW-Authenticate: Bearer error="insufficient_scope", scope="<scope>"`,
 *   the Scope being Counterpoint's own canonical name;
 * - UnknownTool, a Tool name that can't be one, or a Motif no binding has:
 *   the one unknown-Tool error, never naming the Tool;
 * - anything else (a malformed call context) is internal.
 */
export function callRefusal(error: CounterpointError): Answer {
  if (error.type === "ScopeNotGranted" && typeof error.detail === "string" && /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(error.detail)) {
    return {
      status: 403,
      headers: { "www-authenticate": `Bearer error="insufficient_scope", scope="${error.detail}"` },
      rpcError: { code: RPC.invalidRequest, message: "insufficient_scope" },
      reason: "insufficient_scope",
    };
  }
  if (error.type === "UnknownTool") return UNKNOWN_TOOL;
  if (error.type === "InvalidName" && error.detail.kind === "ToolName") return UNKNOWN_TOOL;
  return INTERNAL;
}
