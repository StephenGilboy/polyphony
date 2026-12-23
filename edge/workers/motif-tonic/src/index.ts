// The Tonic Motif's Worker (TON-0002): six reading Tools over the Owner's
// current signed Profile version. Reached only over a service binding from
// Cadence (no routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24), and every answer comes from a version
// signed with a publish key (D-48).
import { WorkerEntrypoint } from "cloudflare:workers";
import { type BackupEntrypoint, copyReader, describeCopies } from "@polyphony/backup";
import { backup } from "./shell/backup.ts";
import { type Env, handleCall, manifestJson } from "./shell/motif.ts";

export class TonicMotif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson();
  }

  /**
   * Calls a Tool with signed Scope claims; a ToolResult as JSON text. The
   * last three values are read by no Tool here: they are passed on because
   * the claims cover them (D-409).
   */
  async call(signedClaims: string, tool: string, argsJson: string, metaJson?: string | null, requestState?: string | null, inputResponsesJson?: string | null): Promise<string> {
    return handleCall(this.env, signedClaims, { tool, argsJson, metaJson, requestState, inputResponsesJson });
  }
}

/** Hands this Worker's sealed, signed copy of itself to the `backup` Worker, the only one that may bind it (OPS-0005). */
export class Backup extends WorkerEntrypoint<Readonly<Record<string, unknown>>> implements BackupEntrypoint {
  async describe() {
    return describeCopies(backup);
  }

  async copy(set: string) {
    return copyReader(backup, this.env, set);
  }
}

export default TonicMotif;
