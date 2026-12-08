// Generated from crates/fugue-wasm/schema/index_keys.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type IndexKeys = IndexKeyWire[];

/**
 * One index verifying key: its id and its 32-byte Ed25519 public key in
 * unpadded base64url.
 */
export interface IndexKeyWire {
  /**
   * The public key: 32 bytes in unpadded base64url.
   */
  key: string;
  /**
   * The key id an index names.
   */
  kid: string;
}
