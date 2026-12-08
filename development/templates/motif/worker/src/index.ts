// The __Motif__ Motif's Worker. Reached only over a service binding from Cadence
// (no routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24). Generic: the Motif template carries
// this file with only the Motif's names changed.
import { WorkerEntrypoint } from "cloudflare:workers";
import { type Args, parseArgs } from "./domain/args.ts";
import { MOTIF, __motif__Manifest } from "./domain/manifest.ts";
import { runTool } from "./domain/tools.ts";
import { type Env, type MotifDomain, handleCall, manifestJson } from "./shell/motif.ts";

const domain: MotifDomain<Args> = { motif: MOTIF, manifest: __motif__Manifest, parseArgs, runTool };

export class __Motif__Motif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson(domain);
  }

  /** Calls a Tool with signed Scope claims; a ToolResult as JSON text. */
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string> {
    return handleCall(domain, this.env, signedClaims, tool, argsJson);
  }
}

export default __Motif__Motif;
