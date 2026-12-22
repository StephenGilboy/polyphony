// The parts of the test runtime these tests use, declared here rather than
// pulling in @cloudflare/workers-types.
declare module "cloudflare:workers" {
  export const env: Readonly<Record<string, unknown>>;
}
declare module "cloudflare:test" {
  export function applyD1Migrations(db: unknown, migrations: unknown): Promise<void>;
}
