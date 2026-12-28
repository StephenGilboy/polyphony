// Generated from crates/counterpoint/schema/owner_proof.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Something that can be used again to pass an Owner step (D-441): a closed
 * list. Only a used-up Held owner request makes one, so each takes a code
 * from the Owner's inbox. An Owner session or a Grant is not one. JSON: its
 * `snake_case` name.
 */
export type OwnerProof = "authenticator" | "backup_codes";
