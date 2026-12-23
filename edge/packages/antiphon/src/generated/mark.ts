// Generated from crates/antiphon-core/schema/mark.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the Owner says about a sender. A sender the Owner never marked, or
 * whose Mark was taken back, has [`Mark::None`].
 */
export type Mark = "none" | "known" | "blocked";
