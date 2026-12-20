// Generated from crates/counterpoint/schema/motif_health_snapshot_use.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What an isolate does with its snapshot now: how usable it is, and
 * whether to read the registry again.
 */
export interface SnapshotUse {
  /**
   * How usable the snapshot is.
   */
  freshness: "Fresh" | "Stale" | "Unusable";
  /**
   * Whether a read of the registry is due: the snapshot isn't fresh and
   * no read was attempted in the last `snapshot_fresh_secs` (a failed
   * read keeps the old snapshot and waits a fresh period).
   */
  read_due: boolean;
}
