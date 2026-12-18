// Generated from crates/antiphon-wasm/schema/facts_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A verified sender's standing, from the Owner's Known and Blocked rows
 * and their handled Messages.
 */
export type StandingWire = "first_time" | "recognised" | "known" | "blocked";

/**
 * The facts the Worker counted: the sender's standing (verified senders
 * only) and today's day.
 */
export interface FactsWire {
  /**
   * The standing: required for a verified sender, refused for a chat one.
   */
  standing?: StandingWire | null;
  /**
   * Today, in days since the Unix epoch.
   */
  today: number;
}
