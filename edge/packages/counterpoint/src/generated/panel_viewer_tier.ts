// Generated from crates/counterpoint/schema/panel_viewer_tier.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Whose view a page is planned for. Copies are made for the public tier
 * only (D-384), so the tier is part of every Copy's key.
 */
export type ViewerTier = "public" | "owner";
