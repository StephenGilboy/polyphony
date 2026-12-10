// The part of the Workers pool's `cloudflare:test` module these tests use
// (declared here, as src/shell/cloudflare-workers.d.ts does for
// `cloudflare:workers`).
declare module "cloudflare:test" {
  /** Runs the object's alarm now if one is scheduled; false when none was. */
  export function runDurableObjectAlarm(stub: unknown): Promise<boolean>;
}
