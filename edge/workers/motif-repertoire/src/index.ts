// The Repertoire Motif's Worker (REP-0003): reading Tools over the Owner's
// published Lessons. Reached only over a service binding from Cadence (no
// routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24). The template's, with Repertoire's Tool
// flows from src/shell/domain.ts.
import { WorkerEntrypoint } from "cloudflare:workers";
import { repertoireDomain as domain } from "./shell/domain.ts";
import { type Env, handleCall, manifestJson } from "./shell/motif.ts";

export class RepertoireMotif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson(domain);
  }

  /** Calls a Tool with signed Scope claims; a ToolResult as JSON text. */
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string> {
    return handleCall(domain, this.env, signedClaims, tool, argsJson);
  }
}

export default RepertoireMotif;
