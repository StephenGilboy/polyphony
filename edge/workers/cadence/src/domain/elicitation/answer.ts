// A Motif's input-required answer, as Cadence passes it on (CAD-0012). Pure.
// A client that may get forms gets Counterpoint's checked rendering
// (mcpInputRequired), never the Motif's own text; any other client gets one
// plain refusal; a form Counterpoint refuses is the generic failure, and the
// log reason names only the refusal's type.
import { mcpInputRequired } from "@polyphony/counterpoint";
import { type Mapped, mapMotifAnswer } from "../result.ts";

export type McpTextResult = { readonly content: { type: "text"; text: string }[]; readonly isError?: true };

/** The MCP InputRequiredResult body Counterpoint rendered: returned to the client as the call's result. */
export type McpFormResult = { readonly resultType: "input_required"; readonly [key: string]: unknown };

/** The answer for a client that can't show forms (no declaration, a 2025-era request, the public chat). */
export const NEEDS_FORMS: McpTextResult = Object.freeze({ content: [{ type: "text", text: "This tool needs a client that can show forms." }], isError: true }) as McpTextResult;

const FAILED: McpTextResult = { content: [{ type: "text", text: "The tool failed." }], isError: true };

export type FormMapped =
  | { readonly result: McpFormResult; readonly outcome: "input_required"; readonly reason: null }
  | { readonly result: McpTextResult; readonly outcome: "form_refused"; readonly reason: "no_elicitation" }
  | { readonly result: McpTextResult; readonly outcome: "bad_answer"; readonly reason: string };

/** A Motif's input-required ToolResult text, for a client that may (or may not) get forms. */
export function mapInputRequired(text: string, formsAllowed: boolean): FormMapped {
  if (!formsAllowed) return { result: NEEDS_FORMS, outcome: "form_refused", reason: "no_elicitation" };
  const r = mcpInputRequired(text);
  if (!r.ok) return { result: FAILED, outcome: "bad_answer", reason: `form:${/^[A-Za-z]{1,40}$/.test(r.error.type) ? r.error.type : "unknown"}` };
  if (r.value["resultType"] !== "input_required") return { result: FAILED, outcome: "bad_answer", reason: "form:unknown" };
  return { result: r.value as McpFormResult, outcome: "input_required", reason: null };
}

/** The kind a Motif's answer text names, or undefined when it isn't a JSON object with a string kind. */
function kindOf(text: string): string | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && typeof (v as { kind?: unknown }).kind === "string" ? (v as { kind: string }).kind : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Any Motif answer as Cadence passes it on: an input-required one through
 * mapInputRequired, every other through mapMotifAnswer (which still turns
 * an unknown kind into the generic failure).
 */
export function mapAnswer(text: unknown, formsAllowed: boolean): Mapped | FormMapped {
  if (typeof text === "string" && kindOf(text) === "input_required") return mapInputRequired(text, formsAllowed);
  return mapMotifAnswer(text);
}

/** Whether a mapped result is a form for the client rather than text. */
export function isFormResult(r: McpTextResult | McpFormResult): r is McpFormResult {
  return (r as { resultType?: unknown }).resultType === "input_required";
}
