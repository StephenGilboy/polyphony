// The Fugue Motif's Worker (FUG-0003): three reading Tools over the signed
// Post index and signed Post versions. Reached only over a service binding
// from Cadence (no routes, no workers.dev); every call carries Scope claims
// that Counterpoint checks (D-04, D-24).
import { WorkerEntrypoint } from "cloudflare:workers";
import { type Args, parseArgs } from "./domain/args.ts";
import { MOTIF, TOOL_LATEST, TOOL_READ, TOOL_SEARCH, fugueManifest } from "./domain/manifest.ts";
import type { ToolOutcome } from "./domain/tools.ts";
import { type Env, type MotifDomain, handleCall, manifestJson } from "./shell/motif.ts";
import { type ToolContext, latest, read, search, storageFailure } from "./shell/reading.ts";

async function runTool(args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  try {
    switch (args.tool) {
      case TOOL_LATEST:
        return await latest(ctx, args.cursor);
      case TOOL_SEARCH:
        return await search(ctx, args.words);
      case TOOL_READ:
        return await read(ctx, args.slug);
    }
  } catch {
    // D1 or R2 failed mid-Tool.
    return storageFailure();
  }
}

const domain: MotifDomain<Args> = { motif: MOTIF, manifest: fugueManifest, parseArgs, runTool };

export class FugueMotif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson(domain);
  }

  /** Calls a Tool with signed Scope claims; a ToolResult as JSON text. */
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string> {
    return handleCall(domain, this.env, signedClaims, tool, argsJson);
  }
}

export default FugueMotif;
