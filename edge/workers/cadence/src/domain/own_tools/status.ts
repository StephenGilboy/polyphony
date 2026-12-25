// The text cadence.motifs answers with (CAD-0008). Pure. Which Motifs are in
// the list, and which carry detail, is Counterpoint's (motifStatusFor): this
// only writes them down, with every time in ISO 8601 UTC.
import type { MotifStatus } from "@polyphony/counterpoint";

/** For any caller without the Owner's Scope: the same words whether or not a Motif they can't see exists. */
const NONE_VISIBLE = "None of the Motifs this connection can use has reported yet.";
/** For the Owner, whose empty list means an empty registry. */
const NONE_REPORTED = "No Motif has reported yet. Each one appears after its first probe.";

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString().replace(".000Z", "Z");

/** `list` as JSON text. `scopes`, the token's, only chooses the note on an empty list. */
export function statusAnswer(list: readonly MotifStatus[], scopes: string): string {
  if (list.length === 0) return JSON.stringify({ motifs: [], note: scopes.split(" ").includes("cadence:read_private") ? NONE_REPORTED : NONE_VISIBLE });
  return JSON.stringify({
    motifs: list.map(({ motif, state, last_change_at, detail }) => ({
      motif,
      state,
      last_change_at: iso(last_change_at),
      ...(detail == null ? {} : { detail: { reason: detail.reason, digest: detail.digest ?? null, history: detail.history.map((t) => ({ ...t, at: iso(t.at) })) } }),
    })),
  });
}
