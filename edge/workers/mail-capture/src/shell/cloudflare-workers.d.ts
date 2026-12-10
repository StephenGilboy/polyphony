// The part of workerd's `cloudflare:workers` module this Worker's tests use.
// Declared here rather than pulling in @cloudflare/workers-types.
declare module "cloudflare:workers" {
  /** Loopback bindings to this Worker's own exports (tests call through them). */
  export const exports: Readonly<Record<string, { fetch(request: Request): Promise<Response> }>>;
}
