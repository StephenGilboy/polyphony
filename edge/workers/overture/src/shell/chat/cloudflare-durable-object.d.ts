// The part of workerd's `cloudflare:workers` module ChatGuard uses: a
// SQLite-backed Durable Object's state (OVT-0005).
declare module "cloudflare:workers" {
  export type SqlValue = string | number | null;
  export type DurableObjectState = {
    readonly storage: {
      readonly sql: {
        exec(query: string, ...bindings: SqlValue[]): { toArray(): Record<string, SqlValue>[] };
      };
      getAlarm(): Promise<number | null>;
      setAlarm(when: number): Promise<void>;
    };
  };
  export abstract class DurableObject<Env = unknown> {
    protected readonly ctx: DurableObjectState;
    protected readonly env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}
