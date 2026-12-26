// The part of the Workers pool's `cloudflare:test` module these tests use
// (declared here, as @polyphony/motif's cloudflare-workers.d.ts does for
// `cloudflare:workers`).
declare module "cloudflare:test" {
  export interface D1Migration {
    name: string;
    queries: string[];
  }
  export function applyD1Migrations(db: unknown, migrations: D1Migration[], migrationsTableName?: string): Promise<void>;
}
