// Generated from crates/repertoire-core/schema/repertoire_config.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Line200 = string;
/**
 * The host of a starting Evidence site: a lowercase DNS name with at least
 * one dot, labels of letters, digits and `-`.
 */
export type Host = string;
export type Line80 = string;
/**
 * A Theme: lowercase letters, digits and `-`, at most
 * [`MAX_THEME_CHARS`].
 */
export type Theme = string;
export type Line60 = string;

/**
 * The Library config. Only [`check_config`] makes one. Its `Debug` leaves
 * out the private terms, so a log line never holds them.
 */
export interface RepertoireConfig {
  agent_caps?: AgentCaps | null;
  content_licence: Line200;
  evidence_hosts: Host[];
  private_terms: Line80[];
  security_themes: Theme[];
  source_labels: Line60[];
  synthetic?: boolean;
  themes: Theme[];
}
/**
 * The Owner's caps on what agents hand in (D-420, D-451), counted over all
 * the Owner's Grants. Only the config holds them, and its `Debug` leaves them
 * out. Without them `repertoire.propose` is closed.
 */
export interface AgentCaps {
  /**
   * Agents' Proposals open at once.
   */
  open_proposals: number;
  /**
   * Refusals for a private term in a day.
   */
  private_refusals_per_day: number;
  /**
   * Proposals in a day.
   */
  proposals_per_day: number;
  /**
   * Tries in a day, refused ones too.
   */
  tries_per_day: number;
}
