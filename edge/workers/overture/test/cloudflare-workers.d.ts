// The part of workerd's `cloudflare:workers` module the tests use.
declare module "cloudflare:workers" {
  /** The Worker's bindings. */
  export const env: Readonly<Record<string, unknown>>;
}
