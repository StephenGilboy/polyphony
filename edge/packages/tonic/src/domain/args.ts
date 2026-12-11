// Tonic's argument check (TON-0001): each Tool's arguments, as its input
// schema in manifest.ts describes them, checked before any section is read.
// Not an access decision (D-24). `args` is the already-parsed arguments
// object; TON-0002's shell gets it from the template's `argsObject`.
import { queryRule } from "./search/tokenise.ts";
import { TONIC_TOOLS, type TonicTool } from "./tools.ts";

export const MIN_SINCE_YEAR = 1900;
export const MAX_SINCE_YEAR = 2100;
export const MAX_AREA = 60;

export type Args =
  | { readonly tool: "tonic.work_history"; readonly since_year?: number }
  | { readonly tool: "tonic.skills"; readonly area?: string }
  | { readonly tool: "tonic.search"; readonly query: string }
  | { readonly tool: Exclude<TonicTool, "tonic.work_history" | "tonic.skills" | "tonic.search"> };

export type ParsedArgs<A> = { readonly ok: true; readonly value: A } | { readonly ok: false };

function isTool(tool: string): tool is TonicTool {
  return (TONIC_TOOLS as readonly string[]).includes(tool);
}

function plainObject(args: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof args !== "object" || args === null || Array.isArray(args)) return undefined;
  const proto: unknown = Object.getPrototypeOf(args);
  return proto === Object.prototype || proto === null ? (args as Record<string, unknown>) : undefined;
}

/** The arguments of `tool`, or not ok: unknown Tools, unknown keys, wrong types and out-of-range values are refused. */
export function parseArgs(tool: string, args: unknown): ParsedArgs<Args> {
  const obj = plainObject(args);
  if (obj === undefined || !isTool(tool)) return { ok: false };
  const keys = Object.keys(obj);
  if (tool === "tonic.work_history") {
    if (keys.length === 0) return { ok: true, value: { tool } };
    const y = obj["since_year"];
    if (keys.length === 1 && keys[0] === "since_year" && Number.isInteger(y) && (y as number) >= MIN_SINCE_YEAR && (y as number) <= MAX_SINCE_YEAR) {
      return { ok: true, value: { tool, since_year: y as number } };
    }
    return { ok: false };
  }
  if (tool === "tonic.skills") {
    if (keys.length === 0) return { ok: true, value: { tool } };
    const area = obj["area"];
    if (keys.length === 1 && keys[0] === "area" && typeof area === "string" && area.isWellFormed() && [...area].length <= MAX_AREA) {
      return { ok: true, value: { tool, area } };
    }
    return { ok: false };
  }
  if (tool === "tonic.search") {
    const query = obj["query"];
    if (keys.length === 1 && keys[0] === "query" && typeof query === "string" && queryRule(query) === null) {
      return { ok: true, value: { tool, query } };
    }
    return { ok: false };
  }
  return keys.length === 0 ? { ok: true, value: { tool } } : { ok: false };
}
