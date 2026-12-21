// The Motifs an env binds (CAD-0002; FU-141): every env binding named
// MOTIF_* is a Motif, named by Counterpoint's motifForBinding. Cadence
// never asks a Motif for its manifest on the request path: the probe run
// does (shell/registry/probe.ts), and each isolate routes from the
// registry's snapshot (shell/registry/snapshot.ts, CAD-0007, D-392).
import { motifForBinding } from "@polyphony/counterpoint";

/** A Motif as Cadence calls it over a service binding. */
export type MotifRpc = {
  /**
   * The last three (CAD-0012, FU-838) are the request's _meta narrowed to
   * its client capabilities, and on a retried call its requestState and
   * inputResponses, each JSON text or null. A Motif that asks no forms
   * declares only the first three and ignores the rest.
   */
  call(signedClaims: string, tool: string, argsJson: string, metaJson: string | null, requestState: string | null, inputResponsesJson: string | null): Promise<string>;
};

/**
 * The Motif ids this env binds (each `MOTIF_*` binding that is set, named by
 * Counterpoint's motifForBinding), without reaching any Motif: the Motifs
 * whose Public Scopes Cadence offers (D-379, FU-746). A binding name
 * Counterpoint refuses names no Motif.
 */
export function boundMotifIds(env: Record<string, unknown>): string[] {
  return Object.keys(env)
    .filter((k) => k.startsWith("MOTIF_") && env[k] !== undefined && env[k] !== null)
    .sort()
    .flatMap((k) => {
      const m = motifForBinding(k);
      return m.ok ? [m.value] : [];
    });
}
