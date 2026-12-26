// The Antiphon Motif's argument check (ANT-0003): the shape only. Not an
// access decision (D-24): the claims have already been checked when this
// runs. A Message's own content (its keys, Fields, lengths and characters)
// is antiphon-core's to judge, so the arguments text goes to it unchanged
// (FU-075): never parsed and re-stringified.
import { type ParsedArgs, argsObject } from "@polyphony/motif/domain";
import { type OwnerArgs, isPublicTool, parseOwnerArgs } from "./owner.ts";

export type MessageTool = "antiphon.intake" | "antiphon.send";
export type Args =
  | { readonly tool: MessageTool; readonly text: string; readonly category: string | undefined; readonly keys: number }
  | { readonly tool: "antiphon.my_messages" }
  | OwnerArgs;

const isPrimitive = (v: unknown): boolean => typeof v === "string" || typeof v === "number" || typeof v === "boolean";
const isAnswer = (v: unknown): boolean => isPrimitive(v) || (Array.isArray(v) && v.every((x) => typeof x === "string"));

/** The arguments of `tool`, or invalid_arguments: a non-object, a nested object, or (for my_messages) any key. */
export function parseArgs(tool: string, argsJson: string): ParsedArgs<Args> {
  if (!isPublicTool(tool)) return parseOwnerArgs(tool, argsJson);
  const args = argsObject(argsJson);
  if (args === undefined) return { ok: false };
  if (tool === "antiphon.my_messages") return Object.keys(args).length === 0 ? { ok: true, value: { tool } } : { ok: false };
  if (tool !== "antiphon.intake" && tool !== "antiphon.send") return { ok: false };
  if (!Object.values(args).every(isAnswer)) return { ok: false };
  const category = typeof args.category === "string" ? args.category : undefined;
  return { ok: true, value: { tool, text: argsJson, category, keys: Object.keys(args).length } };
}
