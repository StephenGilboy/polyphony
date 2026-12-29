// Deploying Workers (INFRA-0004; D-47, FU-105). Each Worker under
// edge/workers/ goes through the wrangler guard (development/scripts/
// environments/wrangler.mjs) only, as `deploy --env <env> --tag <sha>`. A
// Worker whose live version already carries this commit's tag, with no
// generated secret missing, is skipped. Missing generated secrets are put
// with `secret bulk` from a 0600 file that is removed at once, between an
// untagged deploy (so the Worker exists) and the tagged one, so the run ends
// with the tag live and a Worker carries the tag only once its secrets are in. The guard and the Cloudflare API are
// passed in, so this is tested with fakes.
//
// D1 migrations (FER-0004, D-256): before any Worker deploys, each Worker the
// run deploys or prepares whose config binds D1 with a migrations_dir gets
// `d1 migrations apply <binding> --remote`; a failure stops the run. A held
// Worker named in held.json's prepare_storage is prepared on staging only:
// its migrations, then its storage check (checks/), and it is not deployed.
//
// Lost data (OPS-0005): before the first migration, a store or a Worker that
// was lost with its data stops the run, instead of starting again empty. A
// Worker alone is given its old keys back from the copy (backup/lib/restore.mjs):
// a restore marker goes into the component's storage before anything else is
// written, and off again after the tagged deploy. A store that was replaced by an
// empty one is loaded from the copy in between, before its migrations
// (backup/lib/load.mjs). For Fermata's database one more step follows, after
// its migrations and before any Worker is deployed (backup/lib/last-step.mjs).
//
// Staging's seed (REP-0007): on staging only, a Worker with a seed gets its
// synthetic sample rows after its migrations and storage check, before any
// Worker deploys; a failure stops the run.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NEVER_PRODUCTION, storageKey } from "../../../../edge/packages/testkit/src/environments.ts";
import { readJsonc } from "../../environments/lib/jsonc.mjs";
import { ratelimitFill } from "../../environments/lib/rules.mjs";
import { markers } from "../../backup/lib/marker.mjs";
import { planGenerated, repertoireConfigProblems, sourceFromMessage } from "./generated.mjs";
import { parsePepper, subjectIdOf } from "./subject.mjs";

/** Worker directories (edge/workers/<component>/wrangler.jsonc), sorted. */
export function listComponents(workersDir) {
  if (!existsSync(workersDir)) return [];
  return readdirSync(workersDir)
    .filter((c) => statSync(join(workersDir, c)).isDirectory() && existsSync(join(workersDir, c, "wrangler.jsonc")))
    .sort();
}

/** Workers other Workers bind to, deployed right after the Motifs (CAD-0003 PR 2: Cadence's FERMATA binding). */
const BOUND_TO = ["fermata"];

/**
 * The order Workers deploy in (CAD-0002, CAD-0003): every Motif (motif-*)
 * first, then the Workers in BOUND_TO, then the rest, each group sorted, so
 * a service binding (Cadence's MOTIF_* and FERMATA) names a Worker that
 * already exists on a fresh environment.
 */
export function deployOrder(components) {
  const motifs = components.filter((c) => c.startsWith("motif-")).sort();
  const bound = components.filter((c) => BOUND_TO.includes(c)).sort();
  return [...motifs, ...bound, ...components.filter((c) => !c.startsWith("motif-") && !BOUND_TO.includes(c)).sort()];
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
 * is refused for production, so losing it from a list can't deploy it, and
 * so is a production run with Echo off staging-only.json (D-18). Both lists are
 * required: a caller that forgets the held list is refused, never treated
 * as holding nothing. held.json's optional prepare_storage names held
 * Workers whose storage staging prepares (D-256); a name in it that isn't
 * held is refused. Returns { components, stagingOnly, held, prepare } (the
 * middle two: the ones skipped; prepare: staging's prepared Workers, none
 * on production), the components in deploy order (deployOrder).
 */
const ECHO = "motif-echo";

export function componentsFor(env, all, list, heldList) {
  const stagingOnly = namesIn("staging-only.json", list, all);
  const held = namesIn("held.json", heldList, all);
  const both = held.filter((n) => stagingOnly.includes(n));
  if (both.length) throw new Error(`held.json and staging-only.json both name: ${both.join(", ")}`);
  const prepareList = heldList?.prepare_storage ?? [];
  if (!Array.isArray(prepareList) || prepareList.some((n) => typeof n !== "string")) throw new Error(`held.json: expected "prepare_storage": [<held component>, ...]`);
  const notHeld = prepareList.filter((n) => !held.includes(n));
  if (notHeld.length) throw new Error(`held.json: prepare_storage names a Worker that isn't held: ${notHeld.join(", ")}`);
  const deployable = deployOrder(all.filter((c) => !held.includes(c)));
  const heldHere = all.filter((c) => held.includes(c));
  if (env !== "production") return { components: deployable, stagingOnly: [], held: heldHere, prepare: [...prepareList].sort() };
  const never = deployable.filter((c) => NEVER_PRODUCTION.includes(c) && !stagingOnly.includes(c));
  if (never.length) throw new Error(`never deployed to production (D-280), but no deploy list keeps it off: ${never.join(", ")}`);
  // D-18 (CAD-0005): Echo is local's and staging's test Motif. Held or
  // missing from the repo is fine; deployable on production is not.
  if (deployable.includes(ECHO) && !stagingOnly.includes(ECHO)) throw new Error(`${ECHO} serves local and staging only (D-18): staging-only.json must keep it off production`);
  return { components: deployable.filter((c) => !stagingOnly.includes(c)), stagingOnly: deployable.filter((c) => stagingOnly.includes(c)), held: heldHere, prepare: [] };
}

/** The components live in an environment, as Overture's privacy notice lists them (OVT-0009): its deploy list minus the never-public Workers (D-280). */
export function liveComponentsFor(components) {
  return components.filter((c) => !NEVER_PRODUCTION.includes(c));
}

/** A Worker's env-level config (bindings aren't inherited, so the env's own). */
function levelOf(config, env) {
  return config?.env?.[env] ?? {};
}

/** The Workers, of those deployed and prepared, whose env binds D1 with migrations: the ones that get `d1 migrations apply`, in deploy order. */
export function migrationTargets(env, components, prepare, configs) {
  return deployOrder([...new Set([...components, ...prepare])]).filter((c) => (levelOf(configs[c], env).d1_databases ?? []).some((d) => typeof d?.migrations_dir === "string" && d.migrations_dir !== ""));
}

/** Each Worker's wrangler.jsonc under the repo, parsed; a throw names the one that doesn't read. */
export function readConfigs(repo, components) {
  const out = {};
  for (const c of components) {
    const r = readJsonc(readFileSync(join(repo, "edge/workers", c, "wrangler.jsonc"), "utf8"));
    if (!r.ok) throw new Error(`${c}: wrangler.jsonc doesn't read (line ${r.line})`);
    out[c] = r.value;
  }
  return out;
}

/** The placeholders the vars and Rate Limiting bindings of every Worker a run deploys or prepares in env hold (config.mjs's conditional variables). */
export function placeholdersInRun(repo, env) {
  return placeholdersOf(repo, env, repoComponentsFor(repo, env));
}

/** The placeholders the given components' configs use in env (CAD-0005 PR 2: a run with other release lists). */
export function placeholdersOf(repo, env, { components, prepare }) {
  const configs = readConfigs(repo, [...components, ...prepare]);
  const out = new Set();
  for (const c of Object.keys(configs)) {
    const level = levelOf(configs[c], env);
    const isPlaceholder = (v) => typeof v === "string" && /^\{\{[a-z0-9-]+\}\}$/.test(v);
    for (const v of Object.values(level.vars ?? {})) if (isPlaceholder(v)) out.add(v);
    // A listed Rate Limiting binding's numbers are deploy config too (FER-0003 PR 3b).
    for (const r of Array.isArray(level.ratelimits) ? level.ratelimits : []) {
      const fill = typeof r?.name === "string" ? ratelimitFill(c, r.name, env) : undefined;
      if (fill !== undefined) out.add(fill.placeholder);
    }
  }
  return out;
}

/** componentsFor over the repo's edge/workers/, staging-only list and held list. */
export function repoComponentsFor(repo, env) {
  const list = JSON.parse(readFileSync(join(repo, "development/scripts/deploy/staging-only.json"), "utf8"));
  const held = JSON.parse(readFileSync(join(repo, "development/scripts/deploy/held.json"), "utf8"));
  return componentsFor(env, listComponents(join(repo, "edge/workers")), list, held);
}

/** The live version's commit tag ("" when untagged or split), from Cloudflare's answers. */
export function liveTagFrom(deployments, versionById) {
  return String(liveAnnotations(deployments, versionById)?.["workers/tag"] ?? "");
}

/** The live version's source fingerprint (FER-0007 PR 6a), null when untagged, split or without one. */
export function liveSourceFrom(deployments, versionById) {
  return sourceFromMessage(liveAnnotations(deployments, versionById)?.["workers/message"]);
}

function liveAnnotations(deployments, versionById) {
  const latest = deployments?.result?.deployments?.[0];
  const versions = latest?.versions ?? [];
  if (versions.length !== 1 || Number(versions[0].percentage) !== 100) return null;
  return versionById(versions[0].version_id)?.result?.metadata?.annotations ?? null;
}

const ENV_NAME = (env) => new RegExp(`^polyphony-[a-z0-9-]+-${env}$`);

/**
 * FU-105, FU-450: the real names behind a Worker's bound ids. config is the
 * Worker's env-level wrangler config; api has kvTitle(id) and d1Name(id). A
 * bound KV namespace or D1 database must be the component's own, named
 * exactly polyphony-<storage key>-<env> (a Motif's key drops motif-).
 */
export async function boundNameProblems({ config, env, api, component }) {
  const own = `polyphony-${storageKey(String(component))}-${env}`;
  const want = ENV_NAME(env);
  const out = [];
  for (const kv of config.kv_namespaces ?? []) {
    const t = await api.kvTitle(kv.id);
    if (String(t) !== own) out.push(`KV binding ${kv.binding}: namespace ${kv.id} is named ${JSON.stringify(t)}, not ${own}`);
  }
  for (const d of config.d1_databases ?? []) {
    const n = await api.d1Name(d.database_id);
    if (String(n) !== own) out.push(`D1 binding ${d.binding}: database ${d.database_id} is named ${JSON.stringify(n)}, not ${own}`);
  }
  for (const b of config.r2_buckets ?? []) {
    if (!want.test(String(b.bucket_name))) out.push(`R2 binding ${b.binding}: bucket ${b.bucket_name} is not polyphony-...-${env}`);
  }
  return out;
}

/** Whether a live Worker is bound to other stores than its config names (OPS-0005): a store was restored under a new id. live: its bindings (cf-api's workerBindings). */
export function bindsOtherStores(config, live) {
  const bound = (type, binding, resource) => (live ?? []).some((b) => b.type === type && b.name === binding && b.resource === resource);
  return !(
    (config.d1_databases ?? []).every((b) => bound("d1", b.binding, b.database_id)) &&
    (config.kv_namespaces ?? []).every((b) => bound("kv_namespace", b.binding, b.id)) &&
    (config.r2_buckets ?? []).every((b) => bound("r2_bucket", b.binding, b.bucket_name))
  );
}

function call(guard, component, args, what) {
  const r = guard(component, args);
  if (!r || r.status !== 0) throw new Error(`${component}: wrangler ${what} failed`);
  return r;
}

/**
 * guard(component, args) -> { status, stdout }; api.liveTag(script) -> tag,
 * "" or null (no Worker yet); checkNames(component) -> problems, run for
 * every deployed and prepared Worker before the first migration (required
 * when the run migrates or prepares anything); checkLosses() -> { lines, problems, restores }
 * (OPS-0005, backup/lib/losses.mjs), run after it and before the first
 * migration (required when the run migrates anything): a problem stops the run,
 * each restore's stores are loaded (its load()), what changed since its copy is
 * done again (its finish(), which only Fermata's has), and its Worker is deployed with the
 * keys from its copy;
 * bindsElsewhere(component) -> whether its live version is bound to other
 * stores than its config (bindsOtherStores), asked before a Worker is skipped;
 * say(line) prints a line that can't wait for the end of the run: what a finish()
 * leaves for the Owner, at once and again if a deploy after it fails;
 * stagingOnly and held: the Workers componentsFor left out, named in the
 * lines (held first); prepare: held Workers whose storage this run prepares
 * (FER-0004), with configs (each Worker's parsed wrangler.jsonc, for the
 * migrations) and checkStorage(component, "full" | "schema") -> problems;
 * storageChecked: the Workers that have a storage check, run for each one
 * deployed with migrations too (D-356: full on staging, schema on
 * production). Returns
 * { deployed, skipped, lines }; throws on any failure or problem, before
 * any deploy when it's a migration or a storage check. repertoireConfig:
 * readRepertoireConfig's result for the job's Library config (REP-0007), or
 * undefined; a deployed Worker with a repertoire-config row and no sound
 * config stops the run before anything else runs. seeded: the Workers with a
 * staging seed, and seedStorage(component) -> how many sample Lessons it
 * wrote, or a throw (REP-0007); a list for any other environment is refused.
 */
export async function deployWorkers({ components, env, sha, guard, api, manifest, passphrase, claimsSeed, subjectPepper, ownerEmail, ownerTotpSecret, turnstileSecrets, repertoireConfig, backupSigningRoot, backupOutsideKey, checkNames, checkLosses, bindsElsewhere = async () => false, stagingOnly = [], held = [], prepare = [], configs = {}, checkStorage, storageChecked = [], seeded = [], seedStorage, mask = () => {}, say = (l) => console.log(`workers: ${l}`) }) {
  if (seeded.length && env !== "staging") throw new Error(`staging seed: refused for ${env}: only staging is seeded`);
  const lines = [
    ...held.map((c) => (prepare.includes(c) ? `${c}: held; storage prepared (migrations applied, storage check passed); not deployed to ${env}` : `${c}: held (FU-360); not deployed to ${env}`)),
    ...stagingOnly.map((c) => `${c}: staging-only (FU-330); not deployed to ${env}`),
  ];
  for (const c of prepare) if (!held.includes(c)) lines.unshift(`${c}: held; storage prepared (migrations applied, storage check passed); not deployed to ${env}`);
  // REP-0007: a Library config that is missing or refused stops the run before any name check, migration or deploy.
  const configProblems = repertoireConfigProblems({ manifest, env, deployed: components, repertoireConfig, passphrase, claimsSeed });
  if (configProblems.length) throw new Error(`generated secrets: ${configProblems.join("; ")}`);
  // FU-450 first: every deployed or prepared Worker's bound ids must name its own storage before anything is
  // written, so a mis-wired id never gets a migration (or a deploy). Then migrations, for every deployed or
  // prepared Worker with D1 (D-256), then the prepared Workers' storage checks.
  const targets = migrationTargets(env, components, prepare, configs);
  const checkedNames = [...new Set([...components, ...prepare])];
  if (!checkNames && (targets.length || prepare.length)) throw new Error("bound resources (FU-450): no name check is wired, so no migration runs");
  if (checkNames) {
    const problems = [];
    for (const c of checkedNames) problems.push(...(await checkNames(c)).map((p) => `${c}: ${p}`));
    if (problems.length) throw new Error(`bound resources (FU-105, FU-450): ${problems.join("; ")}`);
  }
  // OPS-0005: a lost store or Worker stops the run here. A migration, a key or a Worker made after a loss
  // would make the new, empty store look like the real one. A tree with no Worker has none to lose.
  if (!checkLosses && targets.length) throw new Error("lost data (OPS-0005): no check for it is wired, so no migration runs");
  let restores = [];
  if (checkLosses && components.length + prepare.length > 0) {
    const found = await checkLosses();
    if (found.problems.length) throw new Error(`lost data (OPS-0005): nothing was migrated or deployed: ${found.problems.join(" ")}`);
    lines.push(...found.lines);
    restores = found.restores ?? [];
    for (const r of restores) if (r.marker !== null) await markers(api).write(r.at, r.marker);
    for (const r of restores) await r.load?.();
  }
  for (const c of targets) {
    for (const d of levelOf(configs[c], env).d1_databases ?? []) {
      if (typeof d?.migrations_dir !== "string" || d.migrations_dir === "") continue;
      call(guard, c, ["d1", "migrations", "apply", d.binding, "--remote", "--env", env], "d1 migrations apply");
    }
  }
  for (const c of prepare) {
    if (!checkStorage) throw new Error(`storage check (FU-440): ${c}: no storage check is wired`);
    const problems = await checkStorage(c, "full");
    if (problems.length) throw new Error(`storage check (FU-440): ${c}: ${problems.join("; ")}`);
  }
  // D-356 (FU-498): a deployed Worker that has a storage check runs it after its migrations and before any
  // Worker deploys, so a migration that drops or weakens a trigger stops the run. In full on staging; schema
  // only on production, which never gets the synthetic rows.
  for (const c of targets.filter((t) => !prepare.includes(t) && storageChecked.includes(t))) {
    if (!checkStorage) throw new Error(`storage check (D-356): ${c}: no storage check is wired`);
    const problems = await checkStorage(c, env === "production" ? "schema" : "full");
    if (problems.length) throw new Error(`storage check (D-356): ${c}: ${problems.join("; ")}`);
  }
  for (const c of targets.filter((t) => seeded.includes(t))) {
    if (!seedStorage) throw new Error(`staging seed: ${c}: no seed is wired`);
    lines.push(`${c}: staging seed written (${await seedStorage(c)} sample Lessons)`);
  }
  if (components.length === 0) {
    lines.push(stagingOnly.length || held.length ? `no other Workers: nothing to deploy to ${env}` : "no Workers under edge/workers/: nothing to deploy");
    return { deployed: [], skipped: [], lines };
  }
  const tags = {};
  const existing = {};
  const liveSource = {};
  for (const c of components) {
    tags[c] = await api.liveTag(`polyphony-${c}-${env}`);
    // No reader, or no fingerprint: the Worker's sourced rows are put again (FU-703, FU-605).
    liveSource[c] = tags[c] === null || !api.liveSource ? null : await api.liveSource(`polyphony-${c}-${env}`);
    if (tags[c] === null) existing[c] = [];
    else {
      const r = call(guard, c, ["secret", "list", "--format", "json", "--env", env], "secret list");
      existing[c] = JSON.parse(r.stdout || "[]").map((s) => s.name);
    }
  }
  const plan = planGenerated({ manifest, env, existing, deployed: components, current: components.filter((c) => tags[c] === sha), liveSource, passphrase, claimsSeed, subjectPepper, ownerEmail, ownerTotpSecret, turnstileSecrets, repertoireConfig, backupSigningRoot, backupOutsideKey, restored: Object.fromEntries(restores.map((r) => [r.component, r.secrets])) });
  if (plan.problems.length) throw new Error(`generated secrets: ${plan.problems.join("; ")}`);
  // Never in a log line: Actions logs are public, so each fingerprint, and the derived claims pair's
  // values (D-388: only its kid may show), are masked before any deploy runs.
  for (const fp of Object.values(plan.source)) mask(fp);
  for (const v of plan.masks ?? []) mask(v);
  // Fermata's last step (OPS-0005): the last thing before any Worker is deployed, so none ever serves a database it hasn't been over.
  const left = [];
  if (restores.some((r) => r.finish !== undefined)) {
    const owner = { owner: subjectIdOf(parsePepper(subjectPepper), ownerEmail), totpSecret: ownerTotpSecret };
    for (const r of restores) if (r.finish !== undefined) left.push(...(await r.finish(owner)));
    // Said at once: the marker that would let a later run say it goes with Fermata's own deploy, and what follows that can still fail.
    for (const l of left) say(l);
    lines.push(...left);
  }
  const deployed = [];
  const skipped = [];
  const short = sha.slice(0, 12);
  // Only the tagged deploy, after the secrets, carries the fingerprint: a run that fails
  // between the two leaves none, so the next run puts the sourced rows again.
  const deploy = (c) => call(guard, c, ["deploy", "--env", env, "--tag", sha, "--message", `deploy ${short}${plan.source[c] ? ` src:${plan.source[c]}` : ""}`], "deploy");
  // The deploy before a secret write carries no tag (TON-0005, D-328): a Worker is
  // tagged with this commit only once its secrets are written, so a run that fails
  // between the two leaves it untagged, and a re-run of the same commit writes them
  // (and staging's claims pair to every holder and verifier) again.
  const deployUntagged = (c) => call(guard, c, ["deploy", "--env", env, "--message", `deploy ${short} (before its secrets)`], "deploy");
  const deployOne = async (c) => {
    const put = plan.put[c] ?? {};
    const names = Object.keys(put);
    const restore = restores.find((r) => r.component === c);
    if (tags[c] === sha && names.length === 0 && restore === undefined && !(await bindsElsewhere(c))) {
      skipped.push(c);
      lines.push(`${c}: live version already tagged ${short}; skipped`);
      return;
    }
    if (names.length === 0) deploy(c);
    else {
      deployUntagged(c);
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
    // Last: until here, the next run would finish this restore from the same copy.
    if (restore !== undefined) await markers(api).remove(restore.at);
    deployed.push(c);
    const old = Object.keys(restore?.secrets ?? {});
    const made = names.filter((n) => !old.includes(n));
    lines.push(`${c}: deployed ${short}${old.length ? `; given back ${old.join(", ")}` : ""}${made.length ? `; generated ${made.join(", ")}` : ""}`);
  };
  try {
    for (const c of components) await deployOne(c);
  } catch (e) {
    // Again, beside the error, where whoever reads why the run failed will look.
    for (const l of left) say(l);
    throw e;
  }
  return { deployed, skipped, lines };
}
