// Generated from crates/counterpoint/schema/panel_policy.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The Panel policy's values as they come from config, before they are
 * checked. Build a [`PanelPolicy`] from them with [`PanelPolicy::new`].
 */
export interface PanelPolicy {
  /**
   * A Copy at most this old, in seconds, is shown as Fresh when the read
   * gave no answer or was not made.
   */
  copy_fresh_secs: number;
  /**
   * A Copy older than this, in seconds, is never shown. Above
   * `copy_fresh_secs`.
   */
  copy_stale_secs: number;
}
