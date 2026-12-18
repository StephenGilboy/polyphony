// Generated from crates/counterpoint/schema/owner_totp_source.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Which TOTP secret checks Owner codes (FER-0012, D-374).
 */
export type OwnerTotpSource = "Deploy" | "Stored" | "Absent";
