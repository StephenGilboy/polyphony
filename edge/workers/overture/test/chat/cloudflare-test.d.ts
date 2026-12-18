// The part of the Workers pool's `cloudflare:test` module ChatGuard's tests use.
declare module "cloudflare:test" {
  /** Runs the object's alarm now, if one is set; answers whether one ran. */
  export function runDurableObjectAlarm(stub: unknown): Promise<boolean>;
}
