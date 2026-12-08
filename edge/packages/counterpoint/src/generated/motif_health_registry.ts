// Generated from crates/counterpoint/schema/motif_health_registry.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type MotifId = string;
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

/**
 * The Motif registry: every Motif's health, a version that increases on
 * every change, and the most recent transitions (at most `MAX_HISTORY`).
 */
export interface Registry {
  /**
   * The most recent transitions, oldest first.
   */
  history: HistoryEntry[];
  /**
   * Every Motif's health, by Motif id.
   */
  motifs: {
    [k: string]: MotifHealth;
  };
  /**
   * Increases on every change; at most 2^53 - 1.
   */
  version: number;
}
/**
 * One transition in the registry's history, with its Motif.
 */
export interface HistoryEntry {
  motif: MotifId;
  transition: Transition;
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
/**
 * One Motif's health, as the registry keeps it.
 *
 * This interface was referenced by `undefined`'s JSON-Schema definition
 * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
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
