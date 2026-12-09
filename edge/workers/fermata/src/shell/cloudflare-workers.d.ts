// The part of workerd's `cloudflare:workers` module Fermata's tests use.
// Declared here rather than pulling in @cloudflare/workers-types for one
// binding.
declare module "cloudflare:workers" {
  /** The Worker's bindings (tests read them). */
  export const env: Readonly<Record<string, unknown>>;
}
