// The Repertoire Motif's argument check (REP-0003): each Tool's arguments,
// as its input schema in manifest.ts describes them. Not an access decision
// (D-24): the claims have already been checked when this runs. Unknown keys
// are refused, so a `viewer`, `owner` or `audience` argument is
// invalid_arguments and never reaches the core (FU-789). The caps come from
// Rust's limits(), passed in by the shell, since domain code imports no
// WASM package: a value over its cap reads nothing and never reaches WASM.
import { type ParsedArgs, argsObject, utf8Length } from "./call.ts";
import { TOOL_READ, TOOL_THEMES } from "./manifest.ts";

export type Args = { readonly tool: typeof TOOL_THEMES } | { readonly tool: typeof TOOL_READ; readonly id: string };

/** The caps the arguments are checked against, in UTF-8 bytes, from the binding's limits(). */
export type ArgCaps = { readonly id: number | undefined };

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
    case TOOL_READ: {
      const id = args["id"];
      return members(args, ["id"], ["id"]) && fits(id, caps.id) ? { ok: true, value: { tool, id } } : { ok: false };
    }
    default:
      return { ok: false };
  }
}
