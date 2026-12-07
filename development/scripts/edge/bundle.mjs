// Builds a Worker the way production would get it (MOT-0001): wrangler's own
// bundler, `deploy --dry-run --env <env>`, with an output directory and
// esbuild's metafile. Nothing leaves the machine: a dry run uploads nothing,
// and the child gets no Cloudflare credentials (every CLOUDFLARE_* and CF_*
// variable is removed, not just left unset by convention) and metrics off.
// This runs wrangler directly, not through the guard, because it never
// reaches Cloudflare; the guard is for commands that do.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** The environment a dry run gets: the caller's, minus every Cloudflare credential, with metrics off. */
export function dryRunEnv(base = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (/^(CLOUDFLARE_|CF_)/i.test(k)) continue;
    env[k] = v;
  }
  env.WRANGLER_SEND_METRICS = "false";
  env.WRANGLER_LOG = "error";
  env.CI = "true";
  return env;
}

/** The edge workspace's wrangler (edge/package.json pins it). */
export function wranglerBin(edgeDir) {
  const bin = join(edgeDir, "node_modules", ".bin", "wrangler");
  if (!existsSync(bin)) throw new Error(`wrangler is not installed in ${edgeDir} (run pnpm install there, or check.sh --only fetch)`);
  return bin;
}

/**
 * Bundles the Worker in `workerDir` for `env` into `outDir`; returns the
 * metafile (paths in it are relative to `workerDir`) and the bundle's text.
 */
export function dryRunBundle(edgeDir, workerDir, outDir, env = "production") {
  const metafile = join(outDir, "metafile.json");
  execFileSync(
    wranglerBin(edgeDir),
    ["deploy", "--dry-run", "--env", env, "--outdir", join(outDir, "out"), "--metafile", metafile, "--config", join(workerDir, "wrangler.jsonc")],
    { cwd: edgeDir, env: dryRunEnv(), stdio: "pipe" },
  );
  const out = join(outDir, "out");
  const text = readdirSync(out)
    .filter((f) => /\.(m?js)$/.test(f))
    .map((f) => readFileSync(join(out, f), "utf8"))
    .join("\n");
  return { meta: JSON.parse(readFileSync(metafile, "utf8")), text };
}
