// Deploying Workers (INFRA-0004; D-47, FU-105). Each Worker under
// edge/workers/ goes through the wrangler guard (development/scripts/
// environments/wrangler.mjs) only, as `deploy --env <env> --tag <sha>`. A
// Worker whose live version already carries this commit's tag, with no
// generated secret missing, is skipped. Missing generated secrets are put
// with `secret bulk` from a 0600 file that is removed at once, and since that
// makes a new, untagged version, the tagged code is deployed again after it,
// so the run ends with the tag live. The guard and the Cloudflare API are
// passed in, so this is tested with fakes.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NEVER_PRODUCTION } from "../../../../edge/packages/testkit/src/environments.ts";
import { planGenerated } from "./generated.mjs";

/** Worker directories (edge/workers/<component>/wrangler.jsonc), sorted. */
export function listComponents(workersDir) {
  if (!existsSync(workersDir)) return [];
  return readdirSync(workersDir)
    .filter((c) => statSync(join(workersDir, c)).isDirectory() && existsSync(join(workersDir, c, "wrangler.jsonc")))
    .sort();
}

/**
 * The order Workers deploy in (CAD-0002): every Motif (motif-*) first, then
 * the rest, each group sorted, so a Worker's service binding to a Motif
 * (Cadence's MOTIF_*) names a Worker that already exists on a fresh
 * environment.
 */
export function deployOrder(components) {
  const motifs = components.filter((c) => c.startsWith("motif-")).sort();
  return [...motifs, ...components.filter((c) => !c.startsWith("motif-")).sort()];
}

/** The workers named in a deploy list file, or a throw naming the file. */
function namesIn(file, list, all) {
  const names = list?.workers;
  if (!Array.isArray(names) || names.some((n) => typeof n !== "string")) throw new Error(`${file}: expected {"workers": [<component>, ...]}`);
  const unknown = names.filter((n) => !all.includes(n));
  if (unknown.length) throw new Error(`${file}: not a Worker under edge/workers/: ${unknown.join(", ")}`);
  return names;
}

/**
 * The Workers an environment gets. FU-330: production skips each Worker on
 * the staging-only list (development/scripts/deploy/staging-only.json, e.g.
 * Echo, which serves only local and staging). FUG-0003: both environments
 * skip each Worker on the held list (development/scripts/deploy/held.json),
 * one whose storage or secrets don't exist yet (Fugue, until FU-360). A
 * listed name that isn't a Worker, a malformed list or a name on both lists
 * is refused, so a typo can't let a Worker through. A never-production
 * Worker (D-280, NEVER_PRODUCTION) that neither list keeps off production
 * is refused for production, so losing it from a list can't deploy it. Both lists are
 * required: a caller that forgets the held list is refused, never treated
 * as holding nothing. Returns
 * { components, stagingOnly, held } (the last two: the ones skipped), the
 * components in deploy order (deployOrder).
 */
export function componentsFor(env, all, list, heldList) {
  const stagingOnly = namesIn("staging-only.json", list, all);
  const held = namesIn("held.json", heldList, all);
  const both = held.filter((n) => stagingOnly.includes(n));
  if (both.length) throw new Error(`held.json and staging-only.json both name: ${both.join(", ")}`);
  const deployable = deployOrder(all.filter((c) => !held.includes(c)));
  const heldHere = all.filter((c) => held.includes(c));
  if (env !== "production") return { components: deployable, stagingOnly: [], held: heldHere };
  const never = deployable.filter((c) => NEVER_PRODUCTION.includes(c) && !stagingOnly.includes(c));
  if (never.length) throw new Error(`never deployed to production (D-280), but no deploy list keeps it off: ${never.join(", ")}`);
  return { components: deployable.filter((c) => !stagingOnly.includes(c)), stagingOnly: deployable.filter((c) => stagingOnly.includes(c)), held: heldHere };
}

/** componentsFor over the repo's edge/workers/, staging-only list and held list. */
export function repoComponentsFor(repo, env) {
  const list = JSON.parse(readFileSync(join(repo, "development/scripts/deploy/staging-only.json"), "utf8"));
  const held = JSON.parse(readFileSync(join(repo, "development/scripts/deploy/held.json"), "utf8"));
  return componentsFor(env, listComponents(join(repo, "edge/workers")), list, held);
}

/** The live version's commit tag ("" when untagged or split), from Cloudflare's answers. */
export function liveTagFrom(deployments, versionById) {
  const latest = deployments?.result?.deployments?.[0];
  const versions = latest?.versions ?? [];
  if (versions.length !== 1 || Number(versions[0].percentage) !== 100) return "";
  const v = versionById(versions[0].version_id);
  return String(v?.result?.metadata?.annotations?.["workers/tag"] ?? "");
}

const ENV_NAME = (env) => new RegExp(`^polyphony-[a-z0-9-]+-${env}$`);

/**
 * FU-105: the real names behind a Worker's bound ids. config is the Worker's
 * env-level wrangler config; api has kvTitle(id) and d1Name(id).
 */
export async function boundNameProblems({ config, env, api }) {
  const want = ENV_NAME(env);
  const out = [];
  for (const kv of config.kv_namespaces ?? []) {
    const t = await api.kvTitle(kv.id);
    if (!want.test(String(t))) out.push(`KV binding ${kv.binding}: namespace ${kv.id} is named ${JSON.stringify(t)}, not polyphony-...-${env}`);
  }
  for (const d of config.d1_databases ?? []) {
    const n = await api.d1Name(d.database_id);
    if (!want.test(String(n))) out.push(`D1 binding ${d.binding}: database ${d.database_id} is named ${JSON.stringify(n)}, not polyphony-...-${env}`);
  }
  for (const b of config.r2_buckets ?? []) {
    if (!want.test(String(b.bucket_name))) out.push(`R2 binding ${b.binding}: bucket ${b.bucket_name} is not polyphony-...-${env}`);
  }
  return out;
}

function call(guard, component, args, what) {
  const r = guard(component, args);
  if (!r || r.status !== 0) throw new Error(`${component}: wrangler ${what} failed`);
  return r;
}

/**
 * guard(component, args) -> { status, stdout }; api.liveTag(script) -> tag,
 * "" or null (no Worker yet); checkNames(component) -> problems (optional);
 * stagingOnly and held: the Workers componentsFor left out, named in the
 * lines (held first). Returns { deployed, skipped, lines }; throws on any
 * failure or problem.
 */
export async function deployWorkers({ components, env, sha, guard, api, manifest, passphrase, subjectPepper, checkNames, stagingOnly = [], held = [] }) {
  const lines = [
    ...held.map((c) => `${c}: held (FU-360); not deployed to ${env}`),
    ...stagingOnly.map((c) => `${c}: staging-only (FU-330); not deployed to ${env}`),
  ];
  if (components.length === 0) {
    lines.push(stagingOnly.length || held.length ? `no other Workers: nothing to deploy to ${env}` : "no Workers under edge/workers/: nothing to deploy");
    return { deployed: [], skipped: [], lines };
  }
  const tags = {};
  const existing = {};
  for (const c of components) {
    tags[c] = await api.liveTag(`polyphony-${c}-${env}`);
    if (tags[c] === null) existing[c] = [];
    else {
      const r = call(guard, c, ["secret", "list", "--format", "json", "--env", env], "secret list");
      existing[c] = JSON.parse(r.stdout || "[]").map((s) => s.name);
    }
  }
  const plan = planGenerated({ manifest, env, existing, passphrase, subjectPepper });
  if (plan.problems.length) throw new Error(`generated secrets: ${plan.problems.join("; ")}`);
  if (checkNames) {
    const problems = [];
    for (const c of components) problems.push(...(await checkNames(c)).map((p) => `${c}: ${p}`));
    if (problems.length) throw new Error(`bound resources (FU-105): ${problems.join("; ")}`);
  }
  const deployed = [];
  const skipped = [];
  const short = sha.slice(0, 12);
  const deploy = (c) => call(guard, c, ["deploy", "--env", env, "--tag", sha, "--message", `deploy ${short}`], "deploy");
  for (const c of components) {
    const put = plan.put[c] ?? {};
    const names = Object.keys(put);
    if (tags[c] === sha && names.length === 0) {
      skipped.push(c);
      lines.push(`${c}: live version already tagged ${short}; skipped`);
      continue;
    }
    deploy(c);
    if (names.length) {
      const dir = mkdtempSync(join(tmpdir(), "polyphony-secrets-"));
      const file = join(dir, "secrets.json");
      try {
        writeFileSync(file, JSON.stringify(put), { mode: 0o600 });
        call(guard, c, ["secret", "bulk", file, "--env", env], "secret bulk");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      deploy(c);
    }
    deployed.push(c);
    lines.push(`${c}: deployed ${short}${names.length ? `; generated ${names.join(", ")}` : ""}`);
  }
  return { deployed, skipped, lines };
}
