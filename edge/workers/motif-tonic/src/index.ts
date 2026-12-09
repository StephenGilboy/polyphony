// The Tonic Motif's Worker (TON-0002): six reading Tools over the Owner's
// current signed Profile version. Reached only over a service binding from
// Cadence (no routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24), and every answer comes from a version
// signed with a publish key (D-48).
import { WorkerEntrypoint } from "cloudflare:workers";
import { type Env, handleCall, manifestJson } from "./shell/motif.ts";

export class TonicMotif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson();
  }

  /** Calls a Tool with signed Scope claims; a ToolResult as JSON text. */
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string> {
    return handleCall(this.env, signedClaims, tool, argsJson);
  }
}

export default TonicMotif;
