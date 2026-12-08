// Generated from crates/counterpoint/schema/motif_health_breakers.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Whole seconds since the Unix epoch, at most 2^53 - 1.
 */
export type UnixSeconds = number;

/**
 * One isolate's breakers, by Motif. A closed breaker with no failures is
 * not kept, so it holds at most one entry per Motif that is failing.
 */
export interface IsolateBreakers {
  [k: string]: IsolateBreaker;
}
/**
 * One isolate's breaker for one Motif: failures in a row, and whether it is
 * open. The default is closed with no failures.
 *
 * This interface was referenced by `IsolateBreakers`'s JSON-Schema definition
 * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
 */
export interface IsolateBreaker {
  failures: number;
  open?: OpenBreaker | null;
}
/**
 * When an open breaker opened, and the registry version it opened under.
 */
export interface OpenBreaker {
  at: UnixSeconds;
  under_version: number;
}
