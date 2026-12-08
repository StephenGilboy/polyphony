// Generated from crates/fugue-wasm/schema/call_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Who sent a Response, and how the shell knows a person confirmed it.
 */
export interface CallWire {
  /**
   * How it was confirmed: `person_confirmed`, `chat_send_card` or
   * `unconfirmed`.
   */
  confirmation: string;
  sender: SenderWire;
}
/**
 * Who.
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
