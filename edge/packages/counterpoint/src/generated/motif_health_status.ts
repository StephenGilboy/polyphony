// Generated from crates/counterpoint/schema/motif_health_status.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Whole seconds since the Unix epoch, at most 2^53 - 1.
 */
export type UnixSeconds = number;
/**
 * Whether a Motif is up (D-60).
 */
export type MotifState = "Online" | "Degraded" | "Offline" | "Disabled";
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
 * How the Owner acted. Who acted is always the Owner (only the Owner can,
 * D-61), so no Subject is kept.
 */
export type OwnerVia = "Tool" | "CommandLine";
export type MotifId = string;
export type ArrayOf_MotifStatus = MotifStatus[];

/**
 * One Motif's line in the status answer.
 */
export interface MotifStatus {
  detail?: StatusDetail | null;
  last_change_at: UnixSeconds;
  motif: MotifId;
  state: MotifState;
}
/**
 * The Owner's detail on one Motif.
 */
export interface StatusDetail {
  digest?: string | null;
  history: Transition[];
  reason: Reason;
}
/**
 * A change in a Motif's state, or an accepted manifest whose digest changed.
 */
export interface Transition {
  at: UnixSeconds;
  from: MotifState;
  manifest_changed: boolean;
  reason: Reason;
  to: MotifState;
  via?: OwnerVia | null;
}
