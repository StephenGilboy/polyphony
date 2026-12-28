// Generated from crates/counterpoint/schema/request_began.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Which kind of Owner step began a Held owner request: a closed list, asked
 * when a row is written and when it is read (D-441). It decides whether a
 * new authenticator also replaces the backup codes. JSON: its `snake_case`
 * name.
 */
export type RequestBegan = "totp" | "backup";
