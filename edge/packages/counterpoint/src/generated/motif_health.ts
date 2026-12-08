// Generated from crates/counterpoint/schema/motif_health.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Whole seconds since the Unix epoch, at most 2^53 - 1.
 */
export type UnixSeconds = number;
/**
 * Why a Motif's health is what it is: a closed set of codes, never text from
 * a Motif.
 */
export type Reason =
  | "ProbeTimeout"
  | "ProbeTransport"
  | "ManifestMalformed"
  | "ManifestTooLarge"
  | "ManifestWrongMotif"
  | "ReservedMotif"
  | "IncompatibleContract"
  | "ProbeSlow"
  | "ProbeRecovered"
  | "OwnerDisabled"
  | "OwnerEnabled"
  | "FirstSeen";
/**
 * Whether a Motif is up (D-60).
 */
export type MotifState = "Online" | "Degraded" | "Offline" | "Disabled";

/**
 * One Motif's health, as the registry keeps it.
 */
export interface MotifHealth {
  digest?: string | null;
  failures: number;
  last_change_at: UnixSeconds;
  last_probe_at?: UnixSeconds | null;
  probe_due: boolean;
  reason: Reason;
  state: MotifState;
  successes: number;
}
