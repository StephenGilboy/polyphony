// The Antiphon Motif's Worker. Reached only over a service binding from Cadence
// (no routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24). The template's, with Antiphon's Tool
// flows from src/shell/tools.ts (ANT-0003).
import { WorkerEntrypoint } from "cloudflare:workers";
import { type Args, parseArgs } from "./domain/args.ts";
import { MOTIF, antiphonManifest } from "./domain/manifest.ts";
import { type Env, type MotifDomain, handleCall, manifestJson } from "./shell/motif.ts";
import { runTool } from "./shell/tools.ts";

const domain: MotifDomain<Args> = { motif: MOTIF, manifest: antiphonManifest, parseArgs, runTool };

export class AntiphonMotif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson(domain);
  }

  /** Calls a Tool with signed Scope claims; a ToolResult as JSON text. */
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string> {
    return handleCall(domain, this.env, signedClaims, tool, argsJson);
  }
}

export default AntiphonMotif;
