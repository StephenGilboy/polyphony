// The part of workerd's `cloudflare:workers` module the Motif registry uses
// (CAD-0006): the Durable Object base class and the synchronous key-value
// API of SQLite-backed storage. Merges with ../cloudflare-workers.d.ts.
declare module "cloudflare:workers" {
  export type DurableObjectState = {
    readonly storage: {
      readonly kv: {
        get(key: string): unknown;
        put(key: string, value: unknown): void;
        delete(key: string): boolean;
      };
      transactionSync<R>(fn: () => R): R;
    };
  };
  export abstract class DurableObject<Env = unknown> {
    protected readonly ctx: DurableObjectState;
    protected readonly env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}
