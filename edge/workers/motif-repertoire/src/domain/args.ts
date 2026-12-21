// The Repertoire Motif's argument check (REP-0003): each Tool's arguments,
// as its input schema in manifest.ts describes them. Not an access decision
// (D-24): the claims have already been checked when this runs. Unknown keys
// are refused, so a `viewer`, `owner` or `audience` argument is
// invalid_arguments and never reaches the core (FU-789). The caps come from
// Rust's limits(), passed in by the shell, since domain code imports no
// WASM package: a value over its cap reads nothing and never reaches WASM.
import { type ParsedArgs, argsObject, utf8Length } from "./call.ts";
//
// The curation Tools (REP-0005) take references and words whose meaning is
// the core's: a reason or Audience word is passed on as given and the core
// refuses one it doesn't know. A Proposal to import is passed on as the
// exact text the caller gave, never parsed and re-stringified (FU-075).
import {
  TOOL_APPROVE,
  TOOL_AUDIENCE_SET,
  TOOL_DECLINE,
  TOOL_IMPORT,
  TOOL_PROPOSAL,
  TOOL_PROPOSALS,
  TOOL_READ,
  TOOL_SEARCH,
  TOOL_THEMES,
  TOOL_WITHDRAW,
} from "./manifest.ts";

export type Args =
  | { readonly tool: typeof TOOL_THEMES }
  | { readonly tool: typeof TOOL_SEARCH; readonly words: string; readonly themes: readonly string[] | null }
  | { readonly tool: typeof TOOL_READ; readonly id: string }
  | { readonly tool: typeof TOOL_PROPOSALS; readonly after: string | null }
  | { readonly tool: typeof TOOL_PROPOSAL; readonly reference: string }
  | { readonly tool: typeof TOOL_IMPORT; readonly proposals: readonly string[] }
  | { readonly tool: typeof TOOL_APPROVE; readonly references: readonly string[] }
  | { readonly tool: typeof TOOL_DECLINE; readonly reference: string; readonly reason: string }
  | { readonly tool: typeof TOOL_WITHDRAW; readonly id: string; readonly reason: string }
  | { readonly tool: typeof TOOL_AUDIENCE_SET; readonly id: string; readonly audience: string };

/** The caps the arguments are checked against, in UTF-8 bytes, from the binding's limits(). */
export type ArgCaps = { readonly id: number | undefined; readonly words: number | undefined; readonly proposal: number | undefined };

/**
 * A Proposal reference, a reason word or an Audience word: a short string.
 * A reference is `P-` and ten characters and the words are shorter still;
 * what any of them means is the store's lookup or the core's to say.
 */
export const MAX_WORD_BYTES = 32;

/** The most references one approve takes (the core's approval_form caps it too). */
export const MAX_APPROVE = 10;

/**
 * A non-empty list of distinct well-formed strings. Which are Themes is the
 * core's vocabulary's to say (tools.ts, knownThemes), so distinct and known
 * also bounds the list to the vocabulary's size; the 64 KiB argument bound
 * holds it until then.
 */
function themeList(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((t) => typeof t === "string" && t.isWellFormed()) &&
    new Set(v).size === v.length
  );
}

/** A well-formed string of at most `max` UTF-8 bytes (no cap known: refused). */
function fits(v: unknown, max: number | undefined): v is string {
  return typeof v === "string" && v.isWellFormed() && max !== undefined && utf8Length(v) <= max;
}

/** A list of strings, each within `max`; `distinct` refuses repeats. */
function stringList(v: unknown, min: number, max: number, cap: number | undefined, distinct: boolean): v is string[] {
  return Array.isArray(v) && v.length >= min && v.length <= max && v.every((x) => fits(x, cap)) && (!distinct || new Set(v).size === v.length);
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
    case TOOL_PROPOSALS: {
      if (!members(args, ["after"], [])) return { ok: false };
      if (!Object.hasOwn(args, "after")) return { ok: true, value: { tool, after: null } };
      const after = args["after"];
      return fits(after, MAX_WORD_BYTES) ? { ok: true, value: { tool, after } } : { ok: false };
    }
    case TOOL_PROPOSAL: {
      const reference = args["reference"];
      return members(args, ["reference"], ["reference"]) && fits(reference, MAX_WORD_BYTES) ? { ok: true, value: { tool, reference } } : { ok: false };
    }
    case TOOL_IMPORT: {
      const proposals = args["proposals"];
      // The batch's size against max_import_batch is the config's (the shell); here only that it is a non-empty list.
      return members(args, ["proposals"], ["proposals"]) && stringList(proposals, 1, Number.MAX_SAFE_INTEGER, caps.proposal, false) ? { ok: true, value: { tool, proposals } } : { ok: false };
    }
    case TOOL_APPROVE: {
      const references = args["references"];
      return members(args, ["references"], ["references"]) && stringList(references, 1, MAX_APPROVE, MAX_WORD_BYTES, true) ? { ok: true, value: { tool, references } } : { ok: false };
    }
    case TOOL_DECLINE: {
      const reference = args["reference"];
      const reason = args["reason"];
      return members(args, ["reference", "reason"], ["reference", "reason"]) && fits(reference, MAX_WORD_BYTES) && fits(reason, MAX_WORD_BYTES)
        ? { ok: true, value: { tool, reference, reason } }
        : { ok: false };
    }
    case TOOL_WITHDRAW: {
      const id = args["id"];
      const reason = args["reason"];
      return members(args, ["id", "reason"], ["id", "reason"]) && fits(id, caps.id) && fits(reason, MAX_WORD_BYTES) ? { ok: true, value: { tool, id, reason } } : { ok: false };
    }
    case TOOL_AUDIENCE_SET: {
      const id = args["id"];
      const audience = args["audience"];
      return members(args, ["id", "audience"], ["id", "audience"]) && fits(id, caps.id) && fits(audience, MAX_WORD_BYTES) ? { ok: true, value: { tool, id, audience } } : { ok: false };
    }
    default:
      return { ok: false };
  }
}
