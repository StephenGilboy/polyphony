// A Motif's answer to a Tool call, as Cadence passes it on (CAD-0002,
// security 4). Pure. A Motif's ToolResult (JSON text) becomes MCP text
// content; an error, a malformed answer, a throw or a timeout becomes a
// fixed, generic MCP Tool error, and any detail goes to the log only. A
// timed-out write has a fixed text of its own (CAD-0013).

export type McpCallResult = { readonly content: { type: "text"; text: string }[]; readonly isError?: true };

export type Mapped = { readonly result: McpCallResult; readonly outcome: "ok" | "tool_error" | "bad_answer"; readonly reason: string | null };

const FAILED: McpCallResult = { content: [{ type: "text", text: "The tool failed." }], isError: true };

/** The fixed text for each ToolResult error code; the Motif's own message never reaches the client. */
const ERROR_TEXT: Readonly<Record<string, string>> = {
  invalid_arguments: "Invalid arguments.",
  not_found: "Not found.",
};

/** The generic error for a Motif that threw, timed out on a read or answered nothing usable. */
export const GENERIC_FAILURE: McpCallResult = FAILED;

/**
 * What a client is told when a Tool that may write didn't answer in time
 * (D-404). The write may still be running, hence the wait, which is longer
 * than Cadence holds it. Nothing about the Motif, the cause or a limit.
 */
export const WRITE_TIMED_OUT: McpCallResult = {
  content: [{ type: "text", text: "This took too long to answer, so the change may or may not have gone through. Wait a minute, check whether it did, and only then try again." }],
  isError: true,
};

/** What a client is told when no Owner notice could be stored, so that the blog wasn't touched (D-467). */
export const NO_NOTICE: McpCallResult = {
  content: [{ type: "text", text: "Nothing was changed: a note for the Owner about this change couldn't be stored. Try again in a few minutes." }],
  isError: true,
};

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
