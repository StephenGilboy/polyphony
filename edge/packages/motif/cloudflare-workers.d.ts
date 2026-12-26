// The part of workerd's `cloudflare:workers` module a Motif uses. Declared
// here rather than pulling in @cloudflare/workers-types for one class. Each
// Motif's tsconfig.json includes this file; nothing here references it,
// because Cadence and Fermata declare the module themselves.
declare module "cloudflare:workers" {
  export abstract class WorkerEntrypoint<Env = unknown> {
    protected readonly ctx: { waitUntil(promise: Promise<unknown>): void };
    protected readonly env: Env;
    constructor(ctx: unknown, env: Env);
  }
  /** The Worker's bindings (tests read them). */
  export const env: Readonly<Record<string, unknown>>;
  /** Loopback bindings to this Worker's own exports (tests call through them). */
  export const exports: Readonly<Record<string, unknown>>;
}
