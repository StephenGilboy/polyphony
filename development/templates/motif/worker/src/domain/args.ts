// The __Motif__ Motif's argument check: each Tool's arguments, as its input
// schema in manifest.ts describes them. Not an access decision (D-24): the
// claims have already been checked when this runs.
import { type ParsedArgs, argsObject } from "@polyphony/motif/domain";

export type Args = { readonly tool: "__motif__.todo" };

/** The arguments of `tool`, or invalid_arguments: unknown keys and wrong types are refused. */
export function parseArgs(tool: string, argsJson: string): ParsedArgs<Args> {
  const args = argsObject(argsJson);
  if (args === undefined) return { ok: false };
  if (tool === "__motif__.todo" && Object.keys(args).length === 0) return { ok: true, value: { tool } };
  return { ok: false };
}
