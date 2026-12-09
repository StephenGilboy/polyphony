// Applies Fermata's migrations to the test D1 before each test file (an
// applied migration is recorded and never applied twice). The storage
// tests that write also take a fresh store per test (fixtures.ts,
// freshStorePerTest).
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

const e = env as unknown as { DB: unknown; TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
await applyD1Migrations(e.DB, e.TEST_MIGRATIONS);
