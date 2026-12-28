// Repertoire's domain as shell/motif.ts gives it to the shared pipeline
// (REP-0003; curation REP-0005): its id, manifest, argument check (with the
// binding's caps) and Tool flows. In its own module so that the evals can run
// a Tool in plain Node, without the Worker's entrypoint.
import { limits } from "@polyphony/repertoire";
import { type Args, type ArgCaps, parseArgs } from "../domain/args.ts";
import { MOTIF, TOOL_MY_PROPOSALS, TOOL_PROPOSE, TOOL_READ, TOOL_SEARCH, TOOL_THEMES, repertoireManifest } from "../domain/manifest.ts";
import { type ToolOutcome, outcome, UNAVAILABLE } from "../domain/tools.ts";
import { curationTool } from "./curation.ts";
import { myProposalsTool, proposeTool } from "./propose.ts";
import { type ToolContext, readTool, searchTool, themesTool } from "./reading.ts";

/** The argument caps, from Rust's limits(): read's id is framed_lookup's, search's words are search_words', a Proposal imported or handed in is propose's. */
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
      case TOOL_PROPOSE:
        return await proposeTool(ctx, args.proposal);
      case TOOL_MY_PROPOSALS:
        return await myProposalsTool(ctx);
      default:
        return await curationTool(args, ctx);
    }
  } catch {
    // D1 failed mid-Tool: unavailable, never a partial answer.
    return outcome(UNAVAILABLE, "storage");
  }
}

export const repertoireDomain = {
  motif: MOTIF,
  manifest: (contract: string) => repertoireManifest(contract),
  parseArgs: (tool: string, argsJson: string) => parseArgs(tool, argsJson, caps()),
  runTool,
};
