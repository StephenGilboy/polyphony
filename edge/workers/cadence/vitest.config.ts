// Cadence's tests (CAD-0002). Three Workers projects run Cadence under each
// environment its wrangler.jsonc names, with test configuration only (the
// testkit's claim keys, issuer and Access team; nothing committed in
// wrangler.jsonc). Echo runs beside it as an auxiliary Worker built by
// wrangler's own bundler for staging, so MOTIF_ECHO is a real service
// binding to the real Echo. Tonic runs beside it the same way (TON-0005
// PR 3), as staging runs it until TON-0007: the testkit's claim keys and
// issuer, a made-up frame, an empty KV and no publish keys, so every call
// with good claims answers Unavailable. Fugue runs beside it too (FUG-0011
// PR 4), with its own test fixture config and empty storage;
// Repertoire runs beside it too (REP-0007 PR 3, REP-0010), with
// its own test fixture config and an empty D1;
// test/fixtures/motifs.js holds the misbehaving
// Motifs (stale Contract, cross-named, reserved, hanging, throwing). The
// Motif registry's tests (CAD-0006) get a synthetic Health policy from
// test/registry/fixtures.ts, never from wrangler.jsonc. The registry
// project runs the probe run's tests (CAD-0006 PR 2) under staging's config
// with test/registry/probe/motifs.js bound as MOTIF_* beside the real Echo,
// Tonic, Fugue and Repertoire, so Cadence's own env (and its registry's) holds them, and a
// short probe timeout; the other projects' Motif set is unchanged. Fermata's
// TokenAuthority is test/fixtures/fermata.js, a stand-in answering by token
// name (CAD-0003 PR 2; the plan's named fallback), under each environment's
// polyphony-fermata-<env>. A Node
// project runs the production bundle and Wrangler's own reading of the
// config. Outbound fetches go to the testkit's stand-in for Access's certs
// endpoint, so the real fetchTeamCerts runs in workerd (FU-561).
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { TEST_ACCESS_AUD, TEST_ACCESS_TEAM, accessCertsOutbound } from "@polyphony/testkit/access";
import { TEST_AUTHORIZATION_SERVER, TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { defineConfig } from "vitest/config";
import { dryRunBundle } from "../../../development/scripts/edge/bundle.mjs";
import { INDEX_KEY, fugueBindings } from "../motif-fugue/test/fixtures/config.ts";
import { repertoireTestBindings } from "../motif-repertoire/test/fixtures/config.ts";
import { TEST_HEALTH_POLICY_TEXT, TEST_PROBE_HEALTH_POLICY_TEXT } from "./test/registry/fixtures.ts";

/** The Owner's SubjectId in tests: a well-formed one that isn't the testkit's Subject, so the fake Fermata's grants are a visitor's. */
const TEST_OWNER_SUBJECT_ID = `${"B".repeat(42)}E`;
const TEST_SERVER_NAME = "polyphony-test";

const cadence = import.meta.dirname;
const edge = resolve(cadence, "..", "..");
const echoOut = join(edge, "..", "target", "cadence-test", "echo");
const tonicOut = join(edge, "..", "target", "cadence-test", "tonic");
const fugueOut = join(edge, "..", "target", "cadence-test", "fugue");
const repertoireOut = join(edge, "..", "target", "cadence-test", "repertoire");
/** Tonic's frame in these tests: an invented Owner, never a real one. */
const TONIC_FRAME = JSON.stringify({ owner: "Robin Example", about: "Tonic answers questions about Robin Example's published work (cadence-test).", source: "https://forge.example.org/robin/polyphony" });

// The Contract version this build speaks: Counterpoint's crate version (CONTRACT_VERSION).
const contract = /^version = "([0-9.]+)"$/m.exec(readFileSync(join(edge, "..", "crates", "counterpoint", "Cargo.toml"), "utf8"))?.[1] ?? "";
const keys = JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] });
const signingKey = JSON.stringify({ ...TEST_KEY.jwk, kid: TEST_KEY.kid });

function build(motif: string, out: string): void {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  dryRunBundle(edge, join(edge, "workers", motif), out, "staging");
}

/** A Motif's staging bundle as Miniflare modules: the entry and any WASM beside it. */
function modulesOf(out: string) {
  return [
    { type: "ESModule" as const, path: join(out, "out", "index.js") },
    ...readdirSync(join(out, "out"))
      .filter((f) => f.endsWith(".wasm"))
      .map((f) => ({ type: "CompiledWasm" as const, path: join(out, "out", f) })),
  ];
}

/** Echo and the test Motifs, named as each environment's service bindings name them. */
function auxiliaries(env: "local" | "staging" | "production") {
  return [
    {
      name: `polyphony-motif-echo-${env}`,
      modulesRoot: join(echoOut, "out"),
      modules: modulesOf(echoOut),
      compatibilityDate: "2026-12-01",
      bindings: { POLYPHONY_ENVIRONMENT: env === "production" ? "staging" : env, CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keys },
    },
    {
      // Tonic as staging runs it before the Owner's first publish (TON-0007 PR 1):
      // a publish key set, but no signed Profile pointer in its KV.
      name: `polyphony-motif-tonic-${env}`,
      modulesRoot: join(tonicOut, "out"),
      modules: modulesOf(tonicOut),
      compatibilityDate: "2026-12-01",
      bindings: { POLYPHONY_ENVIRONMENT: env, CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keys, PUBLISH_VERIFYING_KEYS: keys, TONIC_FRAME },
      kvNamespaces: { PROFILE: `tonic-profile-${env}` },
    },
    {
      // Fugue as each environment runs it before the Owner's first publish (FUG-0011 PR 4):
      // its own test fixture config and keys, empty D1 and R2 (no migrations: Cadence's
      // tests reach only its manifest and answers that read nothing), Responses closed
      // in production as there.
      name: `polyphony-motif-fugue-${env}`,
      modulesRoot: join(fugueOut, "out"),
      modules: modulesOf(fugueOut),
      compatibilityDate: "2026-12-01",
      bindings: { POLYPHONY_ENVIRONMENT: env, FUGUE_RESPONSES: env === "production" ? "closed" : "open", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keys, ...fugueBindings() },
      d1Databases: { DB: `fugue-db-${env}` },
      r2Buckets: { POSTS: `fugue-posts-${env}` },
      queueProducers: { MODERATION: `fugue-moderation-${env}` },
    },
    {
      // Fugue with its index signing key and a store of its own, which its test
      // migrates: the Owner is asked and answers through Cadence (FUG-0018),
      // and a draft link's page reads the draft (FUG-0019).
      name: "fugue-asking",
      modulesRoot: join(fugueOut, "out"),
      modules: modulesOf(fugueOut),
      compatibilityDate: "2026-12-01",
      bindings: { POLYPHONY_ENVIRONMENT: env, FUGUE_RESPONSES: "closed", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keys, ...fugueBindings(), FUGUE_INDEX_SIGNING_KEY: JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid }), SITE_ORIGIN: "https://example.com", DRAFT_LINKS: "open" },
      d1Databases: { DB: "fugue-asking-db" },
      r2Buckets: { POSTS: "fugue-asking-posts" },
      queueProducers: { MODERATION: "fugue-asking-moderation" },
    },
    {
      // Repertoire as staging and production run it (REP-0007, REP-0010): its own test fixture config and Owner,
      // an empty D1 (no migrations: Cadence's tests reach only its manifest and answers that
      // are refused before any read). Handing in is open at every level, as there (REP-0004).
      name: `polyphony-motif-repertoire-${env}`,
      modulesRoot: join(repertoireOut, "out"),
      modules: modulesOf(repertoireOut),
      compatibilityDate: "2026-12-01",
      bindings: { POLYPHONY_ENVIRONMENT: env, REPERTOIRE_PROPOSE: "open", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keys, ...repertoireTestBindings },
      d1Databases: { DB: `repertoire-db-${env}` },
    },
    {
      // Fermata's TokenAuthority as each environment's FERMATA binding names it (CAD-0003 PR 2).
      name: `polyphony-fermata-${env}`,
      modules: true,
      scriptPath: join(cadence, "test", "fixtures", "fermata.js"),
      compatibilityDate: "2026-12-01",
    },
    {
      name: "probe-motifs",
      modules: true,
      scriptPath: join(cadence, "test", "registry", "probe", "motifs.js"),
      compatibilityDate: "2026-12-01",
      bindings: { CONTRACT: contract },
    },
    {
      name: "test-motifs",
      modules: true,
      scriptPath: join(cadence, "test", "fixtures", "motifs.js"),
      compatibilityDate: "2026-12-01",
      bindings: { CONTRACT: contract },
    },
  ];
}

/** The probe tests' Motifs, each bound as the Motif it plays (CAD-0006 PR 2). */
const PROBE_MOTIFS = {
  MOTIF_HANGING: { name: "probe-motifs", entrypoint: "HangingManifestMotif" },
  MOTIF_THROWING: { name: "probe-motifs", entrypoint: "ThrowingManifestMotif" },
  MOTIF_HUGE: { name: "probe-motifs", entrypoint: "HugeManifestMotif" },
  MOTIF_DEEP: { name: "probe-motifs", entrypoint: "DeepManifestMotif" },
  MOTIF_BROKEN: { name: "probe-motifs", entrypoint: "IllFormedManifestMotif" },
  MOTIF_NOTTEXT: { name: "probe-motifs", entrypoint: "NotTextManifestMotif" },
  MOTIF_CADENCE: { name: "probe-motifs", entrypoint: "CadenceNamedMotif" },
};

/** Fugue's own migrations, for the one test that runs its publishing (FUG-0018). */
const fugueMigrations = await readD1Migrations(join(edge, "workers", "motif-fugue", "migrations"));

function workers(name: string, environment: "staging" | "production" | undefined, include: string[], probe = false) {
  const env = environment ?? "local";
  const wrangler = environment === undefined ? { configPath: "./wrangler.jsonc" } : { configPath: "./wrangler.jsonc", environment };
  const bindings = {
    CADENCE_ISSUER: TEST_ISSUER,
    CADENCE_AUTHORIZATION_SERVER: TEST_AUTHORIZATION_SERVER,
    CADENCE_VERIFYING_KEYS: keys,
    CADENCE_SIGNING_KEY: signingKey,
    CADENCE_HEALTH_POLICY: probe ? TEST_PROBE_HEALTH_POLICY_TEXT : TEST_HEALTH_POLICY_TEXT,
    CADENCE_OWNER_SUBJECT_ID: TEST_OWNER_SUBJECT_ID,
    TEST_FUGUE_MIGRATIONS: fugueMigrations,
    ...(env === "local" ? {} : { CADENCE_SERVER_NAME: TEST_SERVER_NAME }),
    ...(env === "staging" ? { ACCESS_TEAM_DOMAIN: TEST_ACCESS_TEAM, ACCESS_AUD: TEST_ACCESS_AUD } : {}),
  };
  const serviceBindings = {
    TEST_STALE: { name: "test-motifs", entrypoint: "StaleMotif" },
    TEST_CROSS: { name: "test-motifs", entrypoint: "CrossNamedMotif" },
    TEST_RESERVED: { name: "test-motifs", entrypoint: "ReservedMotif" },
    TEST_HANGING: { name: "test-motifs", entrypoint: "HangingMotif" },
    TEST_THROWING: { name: "test-motifs", entrypoint: "ThrowingMotif" },
    TEST_FAILING_MANIFEST: { name: "test-motifs", entrypoint: "FailingManifestMotif" },
    TEST_RECORDING_ECHO: { name: "test-motifs", entrypoint: "RecordingEchoMotif" },
    TEST_RECORDING_PRIVATE: { name: "test-motifs", entrypoint: "RecordingPrivateMotif" },
    TEST_INSPECTING: { name: "test-motifs", entrypoint: "InspectingMotif" },
    TEST_INSPECTING_ECHO: { name: "test-motifs", entrypoint: "InspectingEchoMotif" },
    TEST_FUGUE_ASKING: { name: "fugue-asking", entrypoint: "FugueMotif" },
    TEST_THROWING_ECHO: { name: "test-motifs", entrypoint: "ThrowingEchoMotif" },
    ...(probe ? PROBE_MOTIFS : {}),
  };
  return {
    plugins: [cloudflareTest({ wrangler, miniflare: { bindings, serviceBindings, d1Databases: { TEST_FUGUE_ASKING_DB: "fugue-asking-db" }, workers: auxiliaries(env), outboundService: accessCertsOutbound } })],
    // CI runs every package's tests at once, so the first test in each workerd
    // project pays the runtime's cold start: 5.03 s for production's only test
    // against Vitest's 5 s default (FU-454). 20 s still shows a real hang.
    test: { name, include, testTimeout: 20_000 },
  };
}

build("motif-echo", echoOut);
build("motif-tonic", tonicOut);
build("motif-fugue", fugueOut);
build("motif-repertoire", repertoireOut);

export default defineConfig({
  test: {
    projects: [
      workers("staging", "staging", ["test/*.test.ts", "test/auth/*.test.ts", "test/registry/*.test.ts", "test/elicitation/*.test.ts"]),
      workers("registry", "staging", ["test/registry/probe/*.test.ts"], true),
      workers("local", undefined, ["test/env/local.test.ts"]),
      workers("production", "production", ["test/env/production.test.ts"]),
      // The bundle check builds with wrangler in beforeAll, which took over the
      // 10 s hook default in CI (FU-454), so hooks get the same limit as tests.
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 180_000, hookTimeout: 180_000 } },
    ],
  },
});
