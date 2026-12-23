// Generated from crates/repertoire-wasm/schema/themes_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A Theme: lowercase letters, digits and `-`, at most
 * [`MAX_THEME_CHARS`].
 */
export type Theme = string;
/**
 * The known Themes (D-401): those in use on the published Lessons the
 * caller may see, most used first, then the config's Themes and security
 * Themes, each once. A Theme named only as a security Theme is listed too,
 * so agents can reuse it; which ones those are isn't said, and the
 * Source labels, hosts and private terms are not in it.
 */
export type ThemesAnswer = Theme[];
