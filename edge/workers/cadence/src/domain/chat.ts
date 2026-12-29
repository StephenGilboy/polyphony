// The public chat's rules (OVT-0003, D-82, D-91, D-198). Pure. The chat's
// Grant is named here and nowhere else (Counterpoint fixes the chat Subject,
// not its Grant); Lockdown opens the chat only on Fermata's "off" (fail
// closed, D-360); a request id is kept only in the logger's UUID shape;
// Tool arguments are a JSON object within MAX_REQUEST_BYTES, as MCP's
// `arguments` are.
import { MAX_REQUEST_BYTES } from "./limits.ts";
import type { McpCallResult } from "./result.ts";

/** The chat's Grant: the key for the per-Grant limit and the claims' grant. */
export const CHAT_GRANT = "chat";

/** The answer while the chat is closed (Lockdown on or unknown, or a limit refused). */
export const UNAVAILABLE: McpCallResult = Object.freeze({ content: [{ type: "text" as const, text: "Unavailable." }], isError: true as const });

/** The answer for a Tool the chat may not call, whether it exists or not. */
export const UNKNOWN_TOOL: McpCallResult = Object.freeze({ content: [{ type: "text" as const, text: "Unknown tool." }], isError: true as const });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The caller's request id if it is a lowercase UUID; otherwise one `mint` makes. */
export function chatRequestId(raw: unknown, mint: () => string): string {
  return typeof raw === "string" && UUID.test(raw) ? raw : mint();
}

/** Whether Fermata's Lockdown answer opens the chat: only exactly "off". */
export function chatOpen(answer: unknown): boolean {
  return answer === "off";
}

export type ChatArgs = { readonly ok: true; readonly args: Record<string, unknown> } | { readonly ok: false };

/** Tool arguments as a JSON object, refused over `maxBytes` (UTF-8, before parsing), unparseable or not an object. */
export function chatArgs(argsJson: unknown, maxBytes = MAX_REQUEST_BYTES): ChatArgs {
  if (typeof argsJson !== "string") return { ok: false };
  if (new TextEncoder().encode(argsJson).byteLength > maxBytes) return { ok: false };
  let v: unknown;
  try {
    v = JSON.parse(argsJson);
  } catch {
    return { ok: false };
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return { ok: false };
  return { ok: true, args: v as Record<string, unknown> };
}
