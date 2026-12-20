// Repertoire's domain as the pipeline runs it (REP-0003): its id, manifest,
// argument check (with the binding's caps) and Tool flows. In its own module
// so the tests can run the same pipeline in-process with chosen bindings.
import { limits } from "@polyphony/repertoire";
import { type Args, type ArgCaps, parseArgs } from "../domain/args.ts";
import { MOTIF, TOOL_READ, TOOL_THEMES, repertoireManifest } from "../domain/manifest.ts";
import { type ToolOutcome, outcome, UNAVAILABLE } from "../domain/tools.ts";
import type { MotifDomain } from "./motif.ts";
import { type ToolContext, readTool, themesTool } from "./reading.ts";

/** The argument caps, from Rust's limits(): read's id is framed_lookup's. */
function caps(): ArgCaps {
  return { id: limits().bytes["framed_lookup"]?.["id"] };
}

async function runTool(args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  try {
    switch (args.tool) {
      case TOOL_THEMES:
        return themesTool(ctx);
      case TOOL_READ:
        return await readTool(ctx, args.id);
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
