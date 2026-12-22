// Repertoire's domain as the pipeline runs it (REP-0003; curation REP-0005): its id, manifest,
// argument check (with the binding's caps) and Tool flows. In its own module
// so the tests can run the same pipeline in-process with chosen bindings.
import { limits } from "@polyphony/repertoire";
import { type Args, type ArgCaps, parseArgs } from "../domain/args.ts";
import { MOTIF, TOOL_READ, TOOL_SEARCH, TOOL_THEMES, repertoireManifest } from "../domain/manifest.ts";
import { type ToolOutcome, outcome, UNAVAILABLE } from "../domain/tools.ts";
import type { MotifDomain } from "./motif.ts";
import { curationTool } from "./curation.ts";
import { type ToolContext, readTool, searchTool, themesTool } from "./reading.ts";

/** The argument caps, from Rust's limits(): read's id is framed_lookup's, search's words are search_words', an imported Proposal is propose's. */
function caps(): ArgCaps {
  const bytes = limits().bytes;
  return { id: bytes["framed_lookup"]?.["id"], words: bytes["search_words"]?.["words"], proposal: bytes["propose"]?.["proposal"] };
}

async function runTool(args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  try {
    switch (args.tool) {
      case TOOL_THEMES:
        return await themesTool(ctx);
      case TOOL_SEARCH:
        return await searchTool(ctx, args.words, args.themes);
      case TOOL_READ:
        return await readTool(ctx, args.id);
      default:
        return await curationTool(args, ctx);
    }
  } catch {
    // D1 failed mid-Tool: unavailable, never a partial answer.
    return outcome(UNAVAILABLE, "storage");
  }
}

export const repertoireDomain: MotifDomain<Args> = {
  motif: MOTIF,
  manifest: repertoireManifest,
  parseArgs: (tool, argsJson) => parseArgs(tool, argsJson, caps()),
  runTool,
};
