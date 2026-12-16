// Generated from crates/counterpoint/schema/owner_code_kind.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Which kind of Owner code a typed string is. The kinds can't overlap: a
 * TOTP code is six digits, a backup code sixteen base32 characters.
 */
export type OwnerCodeKind =
  | {
      kind: "Totp";
    }
  | {
      code: BackupCode;
      kind: "Backup";
    }
  | {
      kind: "Malformed";
    };
/**
 * A backup code in its one normal form: 16 characters from RFC 4648's
 * base32 alphabet (`A-Z`, `2-7`), upper case. JSON: that string.
 */
export type BackupCode = string;
