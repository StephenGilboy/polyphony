// The part of @cloudflare/vitest-plugin's `cloudflare:test` module these
// tests use, declared here rather than pulling in @cloudflare/workers-types.
declare module "cloudflare:test" {
  import type { DurableObjectState } from "cloudflare:workers";
  /** A fresh ExecutionContext, for constructing an entrypoint in a test (OVT-0003). */
  export function createExecutionContext(): { waitUntil(promise: Promise<unknown>): void };
  /** Runs `callback` inside the Durable Object `stub` names, with its instance and state. */
  export function runInDurableObject<O, R>(stub: unknown, callback: (instance: O, state: DurableObjectState) => R | Promise<R>): Promise<R>;
}
