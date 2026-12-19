// Generated from crates/fugue-wasm/schema/call_sender.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Who made a call, as every `fugue:respond` Tool keys its rows: the
 * sender's key, and which side of a tally it counts on.
 */
export interface CallSender {
  /**
   * Verified or chat.
   */
  kind: "verified" | "chat";
  /**
   * The one key for every stored row about this sender.
   */
  sender_key: string;
}
