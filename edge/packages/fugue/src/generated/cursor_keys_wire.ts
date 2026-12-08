// Generated from crates/fugue-wasm/schema/cursor_keys_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The Feed cursor keys: the one that signs and the earlier ones still
 * accepted.
 */
export interface CursorKeysWire {
  /**
   * Earlier keys still accepted.
   */
  accepted: CursorKeyWire[];
  current: CursorKeyWire1;
}
/**
 * One Feed cursor key: its id and its secret (unpadded base64url of 32
 * bytes).
 */
export interface CursorKeyWire {
  /**
   * The key id the cursor names.
   */
  kid: string;
  /**
   * The secret: 32 bytes in unpadded base64url.
   */
  secret: string;
}
/**
 * One Feed cursor key: its id and its secret (unpadded base64url of 32
 * bytes).
 */
export interface CursorKeyWire1 {
  /**
   * The key id the cursor names.
   */
  kid: string;
  /**
   * The secret: 32 bytes in unpadded base64url.
   */
  secret: string;
}
