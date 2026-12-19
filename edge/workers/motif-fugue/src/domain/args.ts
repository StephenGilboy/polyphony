// The Fugue Motif's argument check: each Tool's arguments, as its input
// schema in manifest.ts describes them. Not an access decision (D-24): the
// claims have already been checked when this runs. Caps come from Rust
// (`limits()`): words or a slug over their cap are invalid arguments, read
// nothing and never reach WASM. A cursor over its cap is passed on: the
// core reads one as missing and starts again.
import { limits } from "@polyphony/fugue";
import { type ParsedArgs, argsObject, utf8Length } from "./call.ts";
import { TOOL_LATEST, TOOL_READ, TOOL_SEARCH } from "./manifest.ts";
import { type OwnerArgs, isOwnerTool, parseOwnerArgs } from "./owner.ts";

export type Args =
  | OwnerArgs
  | { readonly tool: typeof TOOL_LATEST; readonly cursor: string | undefined }
  | { readonly tool: typeof TOOL_SEARCH; readonly words: string }
  | { readonly tool: typeof TOOL_READ; readonly slug: string };

/** A well-formed string of at most `max` UTF-8 bytes. */
function fits(v: unknown, max: number | undefined): v is string {
  return typeof v === "string" && v.isWellFormed() && max !== undefined && utf8Length(v) <= max;
}

/** Exactly the members `allowed`, every one in `required` among them. */
function members(args: Readonly<Record<string, unknown>>, allowed: readonly string[], required: readonly string[]): boolean {
  const keys = Object.keys(args);
  return keys.every((k) => allowed.includes(k)) && required.every((k) => Object.hasOwn(args, k));
}

/** The arguments of `tool`, or invalid_arguments: unknown keys, wrong types and over-cap values are refused. */
export function parseArgs(tool: string, argsJson: string): ParsedArgs<Args> {
  if (isOwnerTool(tool)) return parseOwnerArgs(tool, argsJson, limits().bytes.public_post?.slug);
  const args = argsObject(argsJson);
  if (args === undefined) return { ok: false };
  const caps = limits().bytes;
  switch (tool) {
    case TOOL_LATEST: {
      if (!members(args, ["cursor"], [])) return { ok: false };
      const cursor = args["cursor"];
      if (cursor === undefined) return { ok: true, value: { tool, cursor: undefined } };
      return typeof cursor === "string" && cursor.isWellFormed() ? { ok: true, value: { tool, cursor } } : { ok: false };
    }
    case TOOL_SEARCH: {
      const words = args["words"];
      return members(args, ["words"], ["words"]) && fits(words, caps.search_words?.words) ? { ok: true, value: { tool, words } } : { ok: false };
    }
    case TOOL_READ: {
      const slug = args["slug"];
      return members(args, ["slug"], ["slug"]) && fits(slug, caps.public_post?.slug) ? { ok: true, value: { tool, slug } } : { ok: false };
    }
    default:
      return { ok: false };
  }
}
