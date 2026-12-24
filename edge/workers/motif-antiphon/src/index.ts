// The Antiphon Motif's Worker. Reached only over a service binding from Cadence
// (no routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24). The template's, with Antiphon's Tool
// flows from src/shell/domain.ts (ANT-0003).
import { WorkerEntrypoint } from "cloudflare:workers";
import { antiphonDomain as domain } from "./shell/domain.ts";
import { type Env, handleCall, manifestJson } from "./shell/motif.ts";
import { purge } from "./shell/purge.ts";

export class AntiphonMotif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson(domain);
  }

  /**
   * Calls a Tool with signed Scope claims; a ToolResult as JSON text. The
   * last three values are read by no Tool here: they are passed on because
   * the claims cover them (D-409).
   */
  async call(signedClaims: string, tool: string, argsJson: string, metaJson?: string | null, requestState?: string | null, inputResponsesJson?: string | null): Promise<string> {
    return handleCall(domain, this.env, signedClaims, { tool, argsJson, metaJson, requestState, inputResponsesJson }, (work) => this.ctx.waitUntil(work));
  }

  /** The daily Cron Trigger (wrangler.jsonc): the purge, whether or not this environment serves Tools. */
  async scheduled(): Promise<void> {
    await purge(this.env, Math.floor(Date.now() / 1000));
  }
}

export default AntiphonMotif;
