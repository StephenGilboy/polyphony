// The part of the Workers pool's `cloudflare:test` module these tests use
// (declared here, as src/shell/cloudflare-workers.d.ts does for
// `cloudflare:workers`).
declare module "cloudflare:test" {
  /** Runs the object's alarm now if one is scheduled; false when none was. */
  export function runDurableObjectAlarm(stub: unknown): Promise<boolean>;
  /** Runs `fn` inside the object, with its state (tests read storage directly). */
  export function runInDurableObject<R>(stub: unknown, fn: (instance: unknown, state: import("cloudflare:workers").DurableObjectState) => R | Promise<R>): Promise<R>;
}
