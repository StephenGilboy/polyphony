// The tools/list answer (CAD-0002). Pure. Which Tools a token sees is
// Counterpoint's (visibleTools); this shapes them for MCP, in a fixed
// order, with the 2026-07-28 cache fields.
import type { ToolSpec } from "@polyphony/counterpoint";
import { TOOLS_LIST_TTL_MS } from "./limits.ts";

/** Counterpoint accepts only an object input schema (`"type": "object"` at the root). */
export type McpTool = { name: string; description: string; inputSchema: { type: "object"; [k: string]: unknown } };

/** The MCP Tools for Counterpoint's visible Tool specs, sorted by name. */
export function mcpTools(specs: readonly ToolSpec[]): McpTool[] {
  return specs
    .map((s) => ({ name: s.name, description: s.description, inputSchema: s.input_schema as McpTool["inputSchema"] }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The list varies by token, so only the client that asked may cache it (SEP-2549). */
export const TOOLS_LIST_CACHE = { ttlMs: TOOLS_LIST_TTL_MS, cacheScope: "private" } as const;
