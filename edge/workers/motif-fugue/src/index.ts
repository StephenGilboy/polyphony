// The Fugue Motif's Worker (FUG-0003): the Owner's published Posts and Pages,
// readers' Responses, and the Owner's Tools. Reached only over a service
// binding from Cadence (no routes, no workers.dev); every call carries Scope
// claims that Counterpoint checks (D-04, D-24). The class answers `manifest`
// and `call` and nothing else: any other public method would answer over the
// binding with no claims checked.
import { WorkerEntrypoint } from "cloudflare:workers";
import { type BackupEntrypoint, copyReader, describeCopies } from "@polyphony/backup";
import { motifWorker } from "@polyphony/motif";
import { backup } from "./shell/backup.ts";
import { definition } from "./shell/motif.ts";

export class FugueMotif extends motifWorker(definition) {}

/** Hands this Worker's sealed, signed copy of itself to the `backup` Worker, the only one that may bind it (OPS-0005). */
export class Backup extends WorkerEntrypoint<Readonly<Record<string, unknown>>> implements BackupEntrypoint {
  async describe() {
    return describeCopies(backup);
  }

  async copy(set: string) {
    return copyReader(backup, this.env, set);
  }
}

export default FugueMotif;
