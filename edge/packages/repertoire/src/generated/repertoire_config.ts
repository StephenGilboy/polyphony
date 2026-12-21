// Generated from crates/repertoire-core/schema/repertoire_config.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Line200 = string;
/**
 * A host on the Evidence allowlist: a lowercase DNS name with at least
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
  approval_expiry_minutes: number;
  content_licence: Line200;
  evidence_hosts: Host[];
  max_import_batch: number;
  max_open_proposals: number;
  private_terms: Line80[];
  security_themes: Theme[];
  shelf_expiry_days: number;
  source_labels: Line60[];
  synthetic?: boolean;
  themes: Theme[];
}
