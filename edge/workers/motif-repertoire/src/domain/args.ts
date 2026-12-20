// The Repertoire Motif's argument check (REP-0003): each Tool's arguments,
// as its input schema in manifest.ts describes them. Not an access decision
// (D-24): the claims have already been checked when this runs. Unknown keys
// are refused, so a `viewer`, `owner` or `audience` argument is
// invalid_arguments and never reaches the core (FU-789). The caps come from
// Rust's limits(), passed in by the shell, since domain code imports no
// WASM package: a value over its cap reads nothing and never reaches WASM.
import { type ParsedArgs, argsObject, utf8Length } from "./call.ts";
import { TOOL_READ, TOOL_SEARCH, TOOL_THEMES } from "./manifest.ts";

export type Args =
  | { readonly tool: typeof TOOL_THEMES }
  | { readonly tool: typeof TOOL_SEARCH; readonly words: string; readonly themes: readonly string[] | null }
  | { readonly tool: typeof TOOL_READ; readonly id: string };

/** The caps the arguments are checked against, in UTF-8 bytes, from the binding's limits(). */
export type ArgCaps = { readonly id: number | undefined; readonly words: number | undefined };

/**
 * The most Themes one search may filter by: the vocabulary's own cap
 * (repertoire-core's MAX_VOCABULARY), a structural bound only. Which
 * Themes are known is the core's answer (tools.ts, knownThemes).
 */
export const MAX_SEARCH_THEMES = 64;

/** A non-empty list of distinct well-formed strings, at most MAX_SEARCH_THEMES; each is checked against the vocabulary later. */
function themeList(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= MAX_SEARCH_THEMES &&
    v.every((t) => typeof t === "string" && t.isWellFormed()) &&
    new Set(v).size === v.length
  );
}

/** A well-formed string of at most `max` UTF-8 bytes (no cap known: refused). */
function fits(v: unknown, max: number | undefined): v is string {
  return typeof v === "string" && v.isWellFormed() && max !== undefined && utf8Length(v) <= max;
}

/** Exactly the members `allowed`, every one in `required` among them. */
function members(args: Readonly<Record<string, unknown>>, allowed: readonly string[], required: readonly string[]): boolean {
  const keys = Object.keys(args);
  return keys.every((k) => allowed.includes(k)) && required.every((k) => Object.hasOwn(args, k));
}

/** The arguments of `tool`, or invalid_arguments: unknown keys, wrong types and values over their cap are refused. */
export function parseArgs(tool: string, argsJson: string, caps: ArgCaps): ParsedArgs<Args> {
  const args = argsObject(argsJson);
  if (args === undefined) return { ok: false };
  switch (tool) {
    case TOOL_THEMES:
      return members(args, [], []) ? { ok: true, value: { tool } } : { ok: false };
    case TOOL_SEARCH: {
      const words = args["words"];
      const themes = Object.hasOwn(args, "themes") ? args["themes"] : undefined;
      if (!members(args, ["words", "themes"], ["words"]) || !fits(words, caps.words)) return { ok: false };
      if (themes === undefined) return { ok: true, value: { tool, words, themes: null } };
      return themeList(themes) ? { ok: true, value: { tool, words, themes } } : { ok: false };
    }
    case TOOL_READ: {
      const id = args["id"];
      return members(args, ["id"], ["id"]) && fits(id, caps.id) ? { ok: true, value: { tool, id } } : { ok: false };
    }
    default:
      return { ok: false };
  }
}
