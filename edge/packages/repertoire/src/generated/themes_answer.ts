// Generated from crates/repertoire-wasm/schema/themes_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A Theme: lowercase letters, digits and `-`, at most
 * [`MAX_THEME_CHARS`].
 */
export type Theme = string;
/**
 * The configured Theme vocabulary, in the config's order: a list of
 * Themes. The security Themes, Source labels, hosts and private terms are
 * not in it.
 */
export type ThemesAnswer = Theme[];
