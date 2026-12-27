// The Worker under staging's config, with a real local bucket and the four
// real data Workers beside it, built by wrangler's own bundler, so every
// copy crosses the same RPC boundary as when it is deployed. Their stores
// are empty (no migrations) unless a test puts something in. The keys are
// made here, by the code the bootstrap and the deploy use.
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
// @ts-expect-error: a plain script, with no types.
import { componentSigningJwk, newIdentity, publicHalves, recipientEntry, signingRootOf } from "../../../development/scripts/backup/lib/recovery-keys.mjs";
import { dryRunBundle } from "../../../development/scripts/edge/bundle.mjs";
import { OUTSIDE_KEY } from "./test/outside-key.ts";

const edge = resolve(import.meta.dirname, "../..");
const owner = newIdentity();
const root = signingRootOf("staging", owner);
const recipients = [recipientEntry("owner", owner), recipientEntry("github", newIdentity())];

const STORES = {
  fermata: { d1Databases: { DB: "fermata-db" }, kvNamespaces: { OAUTH_KV: "fermata-kv" }, r2Buckets: { SAFETY_LOG: "fermata-log" }, secrets: ["OWNER_TOTP_KEY", "OWNER_BACKUP_PEPPER", "SUBJECT_PEPPER"] },
  "motif-fugue": { d1Databases: { DB: "fugue-db" }, r2Buckets: { POSTS: "fugue-posts" }, secrets: ["FUGUE_INDEX_SIGNING_KEY"] },
  "motif-repertoire": { d1Databases: { DB: "repertoire-db" }, secrets: [] },
  "motif-tonic": { kvNamespaces: { PROFILE: "tonic-kv" }, secrets: ["TONIC_SIGNING_KEY"] },
};

const dataWorkers = Object.entries(STORES).map(([component, { secrets, ...stores }]) => {
  const out = join(edge, "..", "target", "backup-test", component);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  dryRunBundle(edge, join(edge, "workers", component), out, "staging");
  const files = readdirSync(join(out, "out")).filter((f) => f.endsWith(".wasm"));
  return {
    name: `polyphony-${component}-staging`,
    modulesRoot: join(out, "out"),
    modules: [{ type: "ESModule" as const, path: join(out, "out", "index.js") }, ...files.map((f) => ({ type: "CompiledWasm" as const, path: join(out, "out", f) }))],
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["global_fetch_strictly_public"],
    bindings: {
      POLYPHONY_ENVIRONMENT: "staging",
      BACKUP_SETTINGS: JSON.stringify({ commit: "c".repeat(40), recipients, resources: Object.fromEntries(Object.values(stores).flatMap((s) => Object.entries(s))) }),
      BACKUP_SIGNING_KEY: JSON.stringify(componentSigningJwk("staging", root, component)),
      ...Object.fromEntries(secrets.map((s) => [s, `made-up ${s}`])),
    },
    ...stores,
  };
});

const staging = {
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc", environment: "staging" },
      miniflare: {
        workers: dataWorkers,
        bindings: {
          BACKUP_VERIFYING_KEYS: JSON.stringify({ current: publicHalves("staging", root), accepted: [] }),
          OUTSIDE_KEY,
          // For the tests alone: what only the Owner or a data Worker holds.
          OWNER_KEY: owner,
          SIGNING_KEYS: Object.fromEntries(Object.keys(STORES).map((c) => [c, componentSigningJwk("staging", root, c)])),
          WRANGLER_CONFIG: readFileSync("./wrangler.jsonc", "utf8").replaceAll(/^\s*\/\/.*$/gm, ""),
        },
        kvNamespaces: { TONIC_KV: "tonic-kv" },
      },
    }),
  ],
  test: { name: "staging", include: ["test/*.test.ts"], testTimeout: 30_000 },
};

export default defineConfig({
  test: {
    projects: [
      staging,
      // The restore drill builds six Workers and starts two sites of them.
      { test: { name: "node", include: ["test/node/*.test.ts"], pool: "forks", testTimeout: 60_000, hookTimeout: 180_000 } },
    ],
  },
});
