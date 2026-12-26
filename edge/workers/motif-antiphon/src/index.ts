// The Antiphon Motif's Worker. Reached only over a service binding from Cadence
// (no routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24). The class answers `manifest` and `call`,
// and `scheduled` for the platform's Cron Trigger, and nothing else: any
// other public method would answer over the binding with no claims checked.
import { motifWorker } from "@polyphony/motif";
import { definition } from "./shell/motif.ts";
import { purge } from "./shell/purge.ts";

export class AntiphonMotif extends motifWorker(definition) {
  /** The daily Cron Trigger (wrangler.jsonc): the purge, whether or not this environment serves Tools. */
  async scheduled(): Promise<void> {
    await purge(this.env, Math.floor(Date.now() / 1000));
  }
}

export default AntiphonMotif;
