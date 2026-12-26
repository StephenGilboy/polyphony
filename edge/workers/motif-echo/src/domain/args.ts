// Echo's argument check (MOT-0001): each Tool's arguments, as its input
// schema in manifest.ts describes them. Not an access decision (D-24):
// the claims have already been checked when this runs.
import { type ParsedArgs, argsObject } from "@polyphony/motif/domain";

export type Args = { readonly tool: "echo.hello" } | { readonly tool: "echo.say"; readonly text: string };

/** The arguments of `tool`, or invalid_arguments: unknown keys, wrong types and lone surrogates are refused. */
export function parseArgs(tool: string, argsJson: string): ParsedArgs<Args> {
  const args = argsObject(argsJson);
  if (args === undefined) return { ok: false };
  const keys = Object.keys(args);
  if (tool === "echo.hello" && keys.length === 0) return { ok: true, value: { tool } };
  if (tool === "echo.say" && keys.length === 1 && keys[0] === "text") {
    const text = args["text"];
    if (typeof text === "string" && text.isWellFormed()) return { ok: true, value: { tool, text } };
  }
  return { ok: false };
}
