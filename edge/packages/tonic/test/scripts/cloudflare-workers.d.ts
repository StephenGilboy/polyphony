// The part of workerd's `cloudflare:workers` module TON-0003's tests use:
// the test Worker's bindings (the two local KV namespaces).
declare module "cloudflare:workers" {
  export const env: Readonly<Record<string, unknown>>;
}
