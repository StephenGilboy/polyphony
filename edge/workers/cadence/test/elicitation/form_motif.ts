// A Motif for CAD-0012's tests that answers every call with one scripted
// ToolResult and keeps every argument list it was called with. It plays
// Echo (Echo's id, Tool and Scope), handed to Cadence as MOTIF_ECHO through
// freshEnv's overrides: a plain object is all Cadence and the probe run call.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";

export type FormMotif = {
  readonly calls: unknown[][];
  manifest(): Promise<string>;
  call(...args: unknown[]): Promise<string>;
};

export const CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";

/** A form Counterpoint accepts: one confirm box, a request state the Motif made. */
export const GOOD_FORM = JSON.stringify({
  kind: "input_required",
  request_state: "state-marker-7f3a",
  requests: { confirm: { message: "Publish form-marker-91c2?", fields: { confirm: { type: "boolean", title: "Publish" } }, required: ["confirm"] } },
});

/** A form Counterpoint refuses: a link in the message. */
export const LINKED_FORM = JSON.stringify({
  kind: "input_required",
  request_state: "state-marker-7f3a",
  requests: { confirm: { message: "See https://evil.example/form-marker-91c2", fields: { confirm: { type: "boolean", title: "Publish" } }, required: [] } },
});

export function formMotif(answer: string = GOOD_FORM): FormMotif {
  const calls: unknown[][] = [];
  return {
    calls,
    manifest: async () =>
      JSON.stringify({
        motif: "echo",
        contract: CONTRACT_VERSION,
        tools: [{ name: "echo.say", description: "A test Tool.", input_schema: { type: "object", properties: {}, additionalProperties: false }, required_scope: "echo:read" }],
      }),
    call: async (...args: unknown[]) => {
      calls.push(args);
      return answer;
    },
  };
}

/** A 2026-07-28 tools/call for echo.say whose _meta holds `meta` beside the protocol version (capabilities only when given). */
export function callWith(meta: Record<string, unknown>, id = 1) {
  return {
    body: { jsonrpc: "2.0", id, method: "tools/call", params: { name: "echo.say", arguments: {}, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", ...meta } } },
    headers: { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "echo.say" },
  };
}

export type RpcAnswer = { result?: Record<string, unknown>; error?: { code: number } };

/** A JSON-RPC answer, whether it came as JSON or as one SSE message. */
export async function rpcAnswer(r: Response): Promise<RpcAnswer> {
  const text = await r.text();
  const data = text.startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data: ")) ?? "").slice(6);
  return JSON.parse(data) as RpcAnswer;
}
