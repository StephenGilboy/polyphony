// Cadence's log lines (CAD-0002): JSON, one per request, plus one per Motif
// refused at load. Never a token, the Access assertion, a CF-Access-*
// header, claims or Tool arguments; a client-sent Tool name is cut to
// MAX_LOGGED_TOOL_CHARS and JSON-escaped.
import { MAX_LOGGED_TOOL_CHARS } from "../domain/limits.ts";

export type RequestLog = {
  request_id: string;
  rpc_method: string | null;
  tool: string | null;
  motif: string | null;
  status: number | null;
  outcome: string | null;
  reason: string | null;
  detail: string | null;
  duration_ms: number;
};

export function newRequestLog(requestId: string): RequestLog {
  return { request_id: requestId, rpc_method: null, tool: null, motif: null, status: null, outcome: null, reason: null, detail: null, duration_ms: 0 };
}

export function loggedToolName(name: string): string {
  return name.slice(0, MAX_LOGGED_TOOL_CHARS);
}

export function writeLog(line: Record<string, unknown>): void {
  console.log(JSON.stringify(line));
}
