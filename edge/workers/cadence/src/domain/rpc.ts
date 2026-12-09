// The JSON-RPC message a request body holds (CAD-0002). Pure. Cadence reads
// only what it decides on before the MCP SDK runs: the method, the id, and
// for tools/call the Tool's name, from the body alone; the SDK handles the
// rest of the protocol.

export type RpcMessage = {
  readonly method: string;
  /** The request id, or undefined for a notification. */
  readonly id: string | number | null | undefined;
  /** tools/call's `params.name`, when it is a string. */
  readonly toolName: string | undefined;
  /** The whole parsed body, handed to the SDK as is. */
  readonly body: Readonly<Record<string, unknown>>;
};

export type Parsed = { readonly ok: true; readonly message: RpcMessage } | { readonly ok: false; readonly reason: "parse_error" | "batch" | "not_a_request" };

/** One JSON-RPC message from `text`: a batch (an array) and anything without a string method are refused. */
export function parseRpc(text: string): Parsed {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: "parse_error" };
  }
  if (Array.isArray(value)) return { ok: false, reason: "batch" };
  if (value === null || typeof value !== "object") return { ok: false, reason: "not_a_request" };
  const body = value as Record<string, unknown>;
  if (typeof body.method !== "string") return { ok: false, reason: "not_a_request" };
  const id = body.id;
  const okId = id === undefined || id === null || typeof id === "string" || typeof id === "number";
  if (!okId) return { ok: false, reason: "not_a_request" };
  const params = body.params;
  const name = params !== null && typeof params === "object" ? (params as Record<string, unknown>).name : undefined;
  return { ok: true, message: { method: body.method, id: id as RpcMessage["id"], toolName: body.method === "tools/call" && typeof name === "string" ? name : undefined, body } };
}

/**
 * Whether the 2026-07-28 `Mcp-Method` and `Mcp-Name` headers, when sent,
 * disagree with the body. Only the body ever decides; a disagreeing header
 * is refused (HeaderMismatch) before anything else looks at the body.
 */
export function headersDisagree(message: RpcMessage, mcpMethod: string | null, mcpName: string | null): boolean {
  if (mcpMethod !== null && mcpMethod !== message.method) return true;
  if (mcpName !== null && message.method === "tools/call" && mcpName !== message.toolName) return true;
  return false;
}
