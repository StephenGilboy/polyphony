// `pnpm run dev` (CAD-0002): Cadence and Echo in one local `wrangler dev`
// session, the HUMAN check's set-up. wrangler 4.171.0 runs several Workers
// in one session from several configs (`-c a -c b`; the first is the one it
// serves), so this writes two local-only configs under target/cadence-dev/,
// outside edge/workers/ where the environments check and the deploy look:
// Cadence on test/dev/entry.ts, Echo on its own src/index.ts, both with the
// testkit's issuer and claim keys. Nothing here reaches Cloudflare: plain
// `wrangler dev` is local, and the child gets no Cloudflare credentials.
// Usage: pnpm run dev [-- wrangler dev flags, e.g. --port 8788]
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { TEST_AUTHORIZATION_SERVER, TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { dryRunEnv, wranglerBin } from "../../../../../development/scripts/edge/bundle.mjs";

const cadence = resolve(import.meta.dirname, "..", "..");
const edge = resolve(cadence, "..", "..");
const out = join(edge, "..", "target", "cadence-dev");
const keys = JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] });
const claims = { CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keys };

/** The two configs, as `wrangler dev` reads them. */
export function devConfigs(): { cadence: Record<string, unknown>; echo: Record<string, unknown> } {
  const common = { compatibility_date: "2026-12-01", workers_dev: false, preview_urls: false };
  return {
    cadence: {
      ...common,
      name: "polyphony-cadence-local",
      main: join(cadence, "test", "dev", "entry.ts"),
      vars: { POLYPHONY_ENVIRONMENT: "local", ...claims, CADENCE_AUTHORIZATION_SERVER: TEST_AUTHORIZATION_SERVER, CADENCE_SIGNING_KEY: JSON.stringify({ ...TEST_KEY.jwk, kid: TEST_KEY.kid }) },
      services: [{ binding: "MOTIF_ECHO", service: "polyphony-motif-echo-local", entrypoint: "EchoMotif" }],
    },
    echo: {
      ...common,
      name: "polyphony-motif-echo-local",
      main: join(edge, "workers", "motif-echo", "src", "index.ts"),
      vars: { POLYPHONY_ENVIRONMENT: "local", ...claims },
    },
  };
}

if (import.meta.main) {
  mkdirSync(out, { recursive: true });
  const configs = devConfigs();
  writeFileSync(join(out, "cadence.json"), `${JSON.stringify(configs.cadence, null, 2)}\n`);
  writeFileSync(join(out, "echo.json"), `${JSON.stringify(configs.echo, null, 2)}\n`);
  const extra = process.argv.slice(2);
  if (extra[0] === "--") extra.shift();
  const args = ["dev", "-c", join(out, "cadence.json"), "-c", join(out, "echo.json"), ...extra];
  if (args.some((a) => a === "--remote" || a.startsWith("--remote=") || a === "-r")) {
    console.error("dev: --remote is refused: local development never reaches deployed resources");
    process.exit(2);
  }
  const env = dryRunEnv();
  delete env.WRANGLER_LOG;
  delete env.CI;
  const r = spawnSync(wranglerBin(edge), args, { cwd: edge, env, stdio: "inherit" });
  process.exit(r.status ?? 1);
}
