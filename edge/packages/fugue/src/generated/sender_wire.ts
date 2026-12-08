// Generated from crates/fugue-wasm/schema/sender_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Who made the call, as the shell has it: the Subject, and for the chat
 * Subject the hashed chat session and IP.
 */
export interface SenderWire {
  /**
   * Overture's hashed IP, for the chat Subject only.
   */
  ip?: string | null;
  /**
   * The hashed chat session, for the chat Subject only.
   */
  session?: string | null;
  /**
   * The call's Subject.
   */
  subject: string;
}
