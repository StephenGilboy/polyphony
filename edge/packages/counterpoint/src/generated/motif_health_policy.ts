// Generated from crates/counterpoint/schema/motif_health_policy.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The Health policy's values as they come from config, before they are
 * checked. Build a [`HealthPolicy`] from them with [`HealthPolicy::new`].
 */
export interface HealthPolicy {
  /**
   * Accepted, not slow, probes in a row that take a Degraded Motif Online.
   */
  close_after_successes: number;
  /**
   * How long an open isolate breaker refuses calls, in seconds, before it
   * lets one through (half-open).
   */
  isolate_cool_down_secs: number;
  /**
   * Transport failures or timeouts in a row that open an isolate's
   * breaker for a Motif.
   */
  isolate_open_after: number;
  /**
   * Failed probes in a row that take a Degraded Motif Offline.
   */
  open_after_failures: number;
  /**
   * A probe that takes this long or longer, in milliseconds, has timed
   * out. The shell gives up on a probe after this long too.
   */
  probe_timeout_ms: number;
  /**
   * An accepted probe that takes this long or longer, in milliseconds, is
   * slow: it makes an Online Motif Degraded and never counts toward
   * closing. Below `probe_timeout_ms`.
   */
  slow_probe_ms: number;
  /**
   * How long the shell may use a registry snapshot before reading it
   * again, in seconds.
   */
  snapshot_fresh_secs: number;
  /**
   * The oldest registry snapshot a call may be checked against, in
   * seconds; older and the call is refused. At least `snapshot_fresh_secs`.
   */
  snapshot_max_age_secs: number;
}
