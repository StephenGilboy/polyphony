// A Motif's answer to a Tool call, as Cadence passes it on (CAD-0002,
// security 4). Pure. A Motif's ToolResult (JSON text) becomes MCP text
// content; an error, a malformed answer, a throw or a timeout becomes a
// fixed, generic MCP Tool error, and any detail goes to the log only.
import { MAX_LOGGED_DETAIL_CHARS } from "./limits.ts";

export type McpCallResult = { readonly content: { type: "text"; text: string }[]; readonly isError?: true };

export type Mapped = { readonly result: McpCallResult; readonly outcome: "ok" | "tool_error" | "bad_answer"; readonly reason: string | null };

const FAILED: McpCallResult = { content: [{ type: "text", text: "The tool failed." }], isError: true };

/** The fixed text for each ToolResult error code; the Motif's own message never reaches the client. */
const ERROR_TEXT: Readonly<Record<string, string>> = {
  invalid_arguments: "Invalid arguments.",
  not_found: "Not found.",
};

/** The generic error for a Motif that threw, timed out or answered nothing usable. */
export const GENERIC_FAILURE: McpCallResult = FAILED;

/** A Motif's ToolResult JSON text as an MCP call result. */
export function mapMotifAnswer(text: unknown): Mapped {
  let v: unknown;
  try {
    v = typeof text === "string" ? JSON.parse(text) : undefined;
  } catch {
    v = undefined;
  }
  if (v === null || typeof v !== "object") return { result: FAILED, outcome: "bad_answer", reason: "malformed" };
  const r = v as { kind?: unknown; content?: unknown; code?: unknown };
  if (r.kind === "ok" && Array.isArray(r.content)) {
    const content: { type: "text"; text: string }[] = [];
    for (const c of r.content as unknown[]) {
      const item = c as { type?: unknown; text?: unknown } | null;
      if (item === null || typeof item !== "object" || item.type !== "text" || typeof item.text !== "string") {
        return { result: FAILED, outcome: "bad_answer", reason: "malformed" };
      }
      content.push({ type: "text", text: item.text });
    }
    return { result: { content }, outcome: "ok", reason: null };
  }
  if (r.kind === "err" && typeof r.code === "string") {
    const known = Object.hasOwn(ERROR_TEXT, r.code) ? ERROR_TEXT[r.code] : undefined;
    const code = /^[a-z_]{1,32}$/.test(r.code) ? r.code : "unknown";
    return { result: known === undefined ? FAILED : { content: [{ type: "text", text: known }], isError: true }, outcome: "tool_error", reason: `motif:${code}` };
  }
  return { result: FAILED, outcome: "bad_answer", reason: "malformed" };
}

/** A failure's detail, cut for the log (JSON escapes the rest when the line is written). */
export function logDetail(detail: unknown): string {
  const s = detail instanceof Error ? `${detail.name}: ${detail.message}` : String(detail);
  return s.slice(0, MAX_LOGGED_DETAIL_CHARS);
}
