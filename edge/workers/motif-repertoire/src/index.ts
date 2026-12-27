// The Repertoire Motif's Worker (REP-0003): reading Tools over the Owner's
// published Lessons. Reached only over a service binding from Cadence (no
// routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24). The class answers `manifest` and `call`
// and nothing else: any other public method would answer over the binding with
// no claims checked.
import { WorkerEntrypoint, env } from "cloudflare:workers";
import { type BackupEntrypoint, copyReader, describeCopies } from "@polyphony/backup";
import { motifWorker } from "@polyphony/motif";
import { backup } from "./shell/backup.ts";
import { type Env, definitionFor } from "./shell/motif.ts";

// The setting is a plain variable, so it is the same for the life of the isolate.
export class RepertoireMotif extends motifWorker(definitionFor((env as Partial<Env>).REPERTOIRE_PROPOSE)) {}

/** Hands this Worker's sealed, signed copy of itself to the `backup` Worker, the only one that may bind it (OPS-0005). */
export class Backup extends WorkerEntrypoint<Readonly<Record<string, unknown>>> implements BackupEntrypoint {
  async describe() {
    return describeCopies(backup);
  }

  async copy(set: string) {
    return copyReader(backup, this.env, set);
  }
}

export default RepertoireMotif;
