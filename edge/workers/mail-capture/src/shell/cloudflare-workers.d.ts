// The part of workerd's `cloudflare:workers` module this Worker and its
// tests use. Declared here rather than pulling in @cloudflare/workers-types.
declare module "cloudflare:workers" {
  /** Loopback bindings to this Worker's own exports (tests call through them). */
  export const exports: Readonly<Record<string, { fetch(request: Request): Promise<Response> }>>;
  /** The Worker's bindings (tests read them). */
  export const env: Readonly<Record<string, unknown>>;

  export interface SqlCursor<T> {
    toArray(): T[];
    one(): T;
  }
  export interface DurableObjectStorage {
    readonly sql: { exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlCursor<T> };
    transactionSync<R>(fn: () => R): R;
    getAlarm(): Promise<number | null>;
    setAlarm(scheduledTime: number): Promise<void>;
    deleteAlarm(): Promise<void>;
  }
  export interface DurableObjectState {
    readonly storage: DurableObjectStorage;
  }
  /** The base class that gives a Durable Object its RPC methods. */
  export abstract class DurableObject<Env = unknown> {
    protected readonly ctx: DurableObjectState;
    protected readonly env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}
