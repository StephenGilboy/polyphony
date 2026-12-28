// The part of workerd's `cloudflare:workers` module Fermata uses. Declared
// here rather than pulling in @cloudflare/workers-types for one class and
// one binding.
declare module "cloudflare:workers" {
  /** A named entrypoint another Worker reaches over a service binding (FER-0004's TokenAuthority). */
  export abstract class WorkerEntrypoint<Env = unknown> {
    protected readonly ctx: ExecutionContext;
    protected readonly env: Env;
    constructor(ctx: ExecutionContext, env: Env);
  }
  /** The Worker's bindings (tests read them). */
  export const env: Readonly<Record<string, unknown>>;
  /** Loopback bindings to this Worker's own exports (tests call through them). */
  export const exports: Readonly<Record<string, unknown>>;
}

/** What workerd hands a fetch handler beside the request and the bindings. */
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
