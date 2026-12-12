// Edits the staging root's terraform.tfvars for a service-token rotation or
// renewal (INFRA-0005), for development/scripts/infra/access-rotate.sh.
// New values count from the committed file (HEAD), so running the same
// command twice changes nothing more. Only the three access maps change.
//
// A secret rotation always takes --grace: Cloudflare provider 5.30.0 refuses
// client_secret_version without previous_client_secret_expires_at ("Invalid
// Attribute Combination"; staging run 48934042858, 2026-12-12). To cut the old
// secret off at once, renew the token: --leaked does that.
//
// Usage: node access-rotate.mjs <tfvars> <committed-tfvars> <ci|owner|agent|canary> [--leaked] [--grace <RFC 3339>] [--renew]
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const MAPS = { versions: "access_secret_versions", grace: "access_previous_secret_expires_at", generations: "access_generations" };
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function block(text, name) {
  const re = new RegExp(`^${name} = \\{([^}]*)\\}$`, "m");
  const m = re.exec(text);
  if (!m) throw new Error(`${name} is not in the tfvars as a one-level map`);
  return m;
}

/** { versions, grace, generations } from the tfvars text. */
export function parseAccessVars(text) {
  const out = {};
  for (const [k, name] of Object.entries(MAPS)) {
    const body = block(text, name)[1];
    out[k] = {};
    for (const line of body.split("\n").map((l) => l.trim()).filter(Boolean)) {
      const m = /^([a-z]+)\s*=\s*(\d+|"[^"]*")$/.exec(line);
      if (!m) throw new Error(`${name}: can't read "${line}"`);
      out[k][m[1]] = m[2].startsWith('"') ? m[2].slice(1, -1) : Number(m[2]);
    }
  }
  return out;
}

// As tofu fmt writes a map: one entry per line, `=` aligned; {} when empty.
function renderMap(name, map) {
  const keys = ["ci", "owner", "agent", "canary"].filter((k) => k in map);
  if (!keys.length) return `${name} = {}`;
  const w = Math.max(...keys.map((k) => k.length));
  const val = (v) => (typeof v === "number" ? String(v) : `"${v}"`);
  return `${name} = {\n${keys.map((k) => `  ${k.padEnd(w)} = ${val(map[k])}`).join("\n")}\n}`;
}

/**
 * head: the committed tfvars; current: the working copy. Returns the new
 * working copy. opts: { leaked, grace, renew }.
 */
export function rotate(head, current, target, opts = {}) {
  if (!["ci", "owner", "agent", "canary"].includes(target)) throw new Error("the target is ci, owner, agent or canary");
  if (opts.renew && (opts.leaked || opts.grace)) throw new Error("--renew replaces the token; it takes no --leaked or --grace");
  if (opts.leaked && opts.grace) throw new Error("a leaked secret gets no grace period: --leaked renews the token, so its secret is deleted with it");
  if (opts.grace !== undefined && !(RFC3339.test(opts.grace) && Number.isFinite(Date.parse(opts.grace)))) throw new Error("--grace takes an RFC 3339 time, for example 2027-01-08T00:00:00Z");
  const was = parseAccessVars(head);
  const now = parseAccessVars(current);
  if (opts.renew || opts.leaked) {
    if (opts.leaked && target === "canary") throw new Error("the canary's secret never rotates (it is disabled); renew it with --renew");
    if (!(target in was.generations)) throw new Error(`access_generations has no ${target} entry`);
    now.generations[target] = was.generations[target] + 1;
  } else {
    if (target === "canary") throw new Error("the canary's secret never rotates (it is disabled); renew it with --renew");
    if (!opts.grace) throw new Error("a secret rotation needs --grace <RFC 3339> (Cloudflare provider 5.30.0 requires the previous secret's expiry); to cut the old secret off at once, use --renew, or --leaked for a leak");
    // Absent means the account's first secret: version 1.
    now.versions[target] = (was.versions[target] ?? 1) + 1;
    now.grace[target] = opts.grace;
  }
  const bare = Object.keys(now.versions).filter((k) => !(k in now.grace));
  if (bare.length) throw new Error(`access_secret_versions has ${bare.join(", ")} with no access_previous_secret_expires_at entry, which the provider refuses: add one, or renew instead`);
  let text = current;
  for (const [k, name] of Object.entries(MAPS)) text = text.replace(block(text, name)[0], renderMap(name, now[k]));
  return text;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file, headFile, target, ...rest] = process.argv.slice(2);
  const opts = {};
  while (rest.length) {
    const a = rest.shift();
    if (a === "--leaked") opts.leaked = true;
    else if (a === "--renew") opts.renew = true;
    else if (a === "--grace") opts.grace = rest.shift() ?? "";
    else { console.error(`access-rotate: unknown argument: ${a}`); process.exit(2); }
  }
  try {
    writeFileSync(file, rotate(readFileSync(headFile, "utf8"), readFileSync(file, "utf8"), target, opts));
  } catch (e) {
    console.error(`access-rotate: ${e.message}`);
    process.exit(1);
  }
}
