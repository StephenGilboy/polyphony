// What the real drill reads, with the Owner's own `gh` and `wrangler`
// sign-ins: public settings, the sealed copies and the live home page.
// Nothing here writes, and no sign-in is printed or stored.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { cfApi } from "../../deploy/lib/cf-api.mjs";
import { REPO, buildGaps, buildWorkers } from "./site.mjs";
import { PUBLIC_VARS } from "./stand-ins.mjs";

const quiet = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: join(REPO, "edge"), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_WRITE_LOGS: "false", NO_COLOR: "1" } });
  return r.status === 0 ? r.stdout : null;
};

function cloudflare() {
  try {
    return JSON.parse(quiet("node_modules/.bin/wrangler", ["auth", "token", "--json"])).token ?? null;
  } catch {
    return null;
  }
}

/** The account that holds the copies: the one named in the environment, or the only one whose bucket can be listed. */
async function readBucket(token, environment) {
  const bucket = `polyphony-backup-${environment}`;
  const listed = await fetch("https://api.cloudflare.com/client/v4/accounts?per_page=50", { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => null);
  const ids = process.env.CLOUDFLARE_ACCOUNT_ID ? [process.env.CLOUDFLARE_ACCOUNT_ID] : (listed?.result ?? []).map((a) => a.id);
  for (const accountId of ids) {
    const api = cfApi({ token, accountId });
    const files = await api.r2List(bucket, "sets/").catch(() => null);
    if (files !== null) return { list: async () => files, get: (key) => api.r2Get(bucket, key) };
  }
  return null;
}

/** Everything the real drill needs from this machine, every gap at once -> { gaps, vars, bucket }. */
async function preflight(environment) {
  const gaps = buildGaps();
  const vars = Object.fromEntries(PUBLIC_VARS.map((n) => [n, quiet("gh", ["variable", "get", n, "--env", environment])?.replace(/\n$/, "")]).filter(([, v]) => v !== undefined));
  const missing = PUBLIC_VARS.filter((n) => vars[n] === undefined && !n.includes("STAGING"));
  if (missing.length > 0) gaps.push(`gh can't read ${missing.length} of ${environment}'s variables (${missing.join(", ")}): gh auth login`);
  const token = cloudflare();
  if (token === null) gaps.push("wrangler isn't installed or signed in: cd edge && node_modules/.bin/wrangler login");
  const bucket = token === null ? null : await readBucket(token, environment);
  if (token !== null && bucket === null) gaps.push("this Cloudflare sign-in can't list the copies, or Cloudflare didn't answer; if it has several accounts, set CLOUDFLARE_ACCOUNT_ID to the one that holds them");
  return { gaps, vars, bucket };
}

async function liveHome(vars) {
  const r = await fetch(`https://${vars.POLYPHONY_PRODUCTION_HOST}/`).catch(() => null);
  return r?.ok ? r.text() : "";
}

export const REAL = Object.freeze({ preflight, liveHome, build: buildWorkers });
