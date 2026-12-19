// Generated from crates/fugue-wasm/schema/my_response_rows.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type MyResponseRows = MyResponseWire[];

/**
 * One of the sender's stored Responses, as the shell selected it.
 */
export interface MyResponseWire {
  /**
   * When it arrived, Unix seconds.
   */
  arrived: number;
  /**
   * Whether the Owner has handled it.
   */
  handled: boolean;
  /**
   * The Post it answers.
   */
  post: string;
  /**
   * The Response's reference (its id).
   */
  reference: string;
}
