// The release dry run (PLAT-0021): what a run in env would deploy and
// the generated secrets each deployed Worker would get, by name only, and
// every gap in one list. PR 1 resolves it from the repo alone (deploy lists
// and the secrets manifest); the vars-level checks are the environments
// rules (var-names, var-placeholder and the rest, run by the gate). PR 2
// adds the production job's run before its first apply (checkRelease), with
// production's real values: each Worker filled, bundled and its generated
// secrets planned, writing nothing.
import { ADD_KEY, OUTSIDE_KEY_STAND_IN } from "../../backup/lib/outside-key.mjs";
import { SIGNING_ROOT, SIGNING_ROOT_STAND_IN } from "../../backup/lib/recovery-keys.mjs";
import { CLAIMS_SEED, manifestProblems, planGenerated, rowIn } from "./generated.mjs";
import { CLAIMS_SEED_STAND_IN } from "./config.mjs";
import { REPERTOIRE_CONFIG_VAR } from "../../environments/lib/repertoire.mjs";
import { storageKey } from "../../../../edge/packages/testkit/src/environments.ts";
import { TURNSTILE_COMPONENTS, turnstileOutputs } from "./production-facts.mjs";

// Stand-ins for a fact this run's plan makes (it has no value until the apply): well-formed, never a test key.
const STAND_IN = {
  sitekey: "0x4AAAAAAAmadebythisrunsitekey",
  secret: "0x4AAAAAAAmadebythisrunsecret0",
  d1: "00000000-0000-4000-8000-000000000000",
  kv: "0".repeat(32),
};
/**
 * Stand-ins for production's secrets the dry run reads, before the
 * approval (D-373): production-plan holds none of them, so the dry run reads
 * these in their place. Well-formed (readDeployConfig and planGenerated read
 * them), never a sample value (SAMPLE_DEPLOY_CONFIG's are refused), never in a
 * filled config (the fill takes none of them) and never written: their
 * generated values are dropped with the rest. Each is named in the run's
 * lines; the real ones are checked after the approval, in production.
 */
export const SECRET_STAND_INS = Object.freeze({
  POLYPHONY_SUBJECT_PEPPER: Buffer.alloc(32, 0x5a).toString("base64url"),
  POLYPHONY_OWNER_TOTP_SECRET: "DRYRUNSTANDINDRYRUNSTANDINDRYRUN",
  POLYPHONY_OWNER_EMAIL: "stand-in.owner@dry-run.invalid",
  POLYPHONY_ACCESS_OWNER_IDENTITY: "stand-in.access@dry-run.invalid",
  // D-388: production's claims seed, 32 fixed bytes, so the claims pair is planned by name only.
  [CLAIMS_SEED]: CLAIMS_SEED_STAND_IN,
  // D-397: the backup signing root, so each Worker's signing key is planned by name only.
  [SIGNING_ROOT]: SIGNING_ROOT_STAND_IN,
  // D-399: the backup Worker's Backblaze key, planned by name only.
  [ADD_KEY]: OUTSIDE_KEY_STAND_IN,
  // D-400: Repertoire's Library config. Not marked synthetic (the core refuses that in production), with one
  // made-up private term (an empty list is refused there). Its term is never sent to ::add-mask::: a masked
  // word in production-plan can drop the job's outputs (FU-638).
  [REPERTOIRE_CONFIG_VAR]: JSON.stringify({
    themes: ["dry-run-stand-in"],
    security_themes: [],
    source_labels: ["Dry run stand-in"],
    evidence_hosts: ["dry-run.invalid"],
    private_terms: ["dry-run-stand-in-term"],
    shelf_expiry_days: 90,
    max_open_proposals: 25,
    max_import_batch: 10,
    approval_expiry_minutes: 15,
  }),
});

/**
 * env with SECRET_STAND_INS in place of those secrets, for the dry run
 * before approval -> { vars, lines, problems }. A real value already set is a
 * problem: production-plan must hold none of them.
 */
export function beforeApprovalVars(env) {
  const problems = Object.keys(SECRET_STAND_INS)
    .filter((n) => typeof env[n] === "string" && env[n] !== "")
    .map((n) => `${n} is set before the approval; production-plan must not hold it (D-373)`);
  const lines = Object.keys(SECRET_STAND_INS).map((n) => `${n}: checked after approval; a stand-in was used`);
  return { vars: { ...env, ...SECRET_STAND_INS }, lines, problems };
}

/**
 * Production's state facts before the apply (production-facts.sh's files,
 * null when it couldn't read them) and the plan (`tofu show -json`).
 * A fact missing from state that this run's plan changes gets a named
 * stand-in; a missing Turnstile pair (each Worker's own, OVT-0007) the plan
 * doesn't make is a problem; a missing storage id the plan doesn't make is
 * left for the fill to name.
 * -> { turnstile: { component: pair }, storage, madeByRun: [names], problems }.
 */
export function factsBeforeApply({ turnstile, storage, plan, components }) {
  const changes = (name) => {
    const a = plan?.output_changes?.[name]?.actions;
    return Array.isArray(a) && a.some((x) => x !== "no-op");
  };
  const madeByRun = [];
  const problems = [];
  const pairs = { ...(turnstile ?? {}) };
  for (const c of TURNSTILE_COMPONENTS) {
    if (Object.hasOwn(pairs, c)) continue;
    const outputs = turnstileOutputs(c);
    if (outputs.some(changes)) {
      pairs[c] = { sitekey: STAND_IN.sitekey, secret: STAND_IN.secret };
      madeByRun.push(...outputs);
    } else problems.push(`production's state has no ${c} Turnstile pair (${outputs.join(" and ")}), and this run's plan doesn't make one`);
  }
  const ids = { d1: { ...(storage?.d1 ?? {}) }, kv: { ...(storage?.kv ?? {}) } };
  if (changes("storage")) {
    for (const c of components) {
      const key = storageKey(c);
      for (const kind of ["d1", "kv"]) {
        if (ids[kind][key] !== undefined) continue;
        ids[kind][key] = STAND_IN[kind];
        madeByRun.push(`storage.${kind}.${key}`);
      }
    }
  }
  return { turnstile: pairs, storage: ids, madeByRun, problems };
}

/**
 * The production job's dry run (PR 2). fill(c) -> deployConfigGaps's result
 * for the deployed Worker; bundle(c) -> wrangler deploy --dry-run's exit
 * status (only for a Worker that fills); existing(c) -> its secret names
 * now ([] for a new Worker; throws to name a gap); secretsFor: the inputs
 * planGenerated reads. Values planGenerated makes are dropped at once: only
 * names leave. -> { workers: [{ component, config, generated }],
 * notDeployed, problems }, every gap in one list. config: true only when
 * the Worker filled and bundled; generated: null when the secrets weren't
 * planned (the manifest refused), so the lines never claim what the
 * refusal beside them denies.
 */
export async function checkRelease({ env, components, stagingOnly = [], held = [], manifest, fill, bundle, existing, secretsFor = {} }) {
  const base = resolveRelease({ env, components, stagingOnly, held, manifest });
  const problems = [...base.problems];
  const config = {};
  for (const c of components) {
    const f = fill(c);
    if (!f.ok) {
      for (const r of f.reasons) problems.push(`${c}: ${r}`);
      config[c] = false;
      continue;
    }
    config[c] = bundle(c) === 0;
    if (!config[c]) problems.push(`${c}: wrangler deploy --dry-run failed`);
  }
  const names = {};
  for (const c of components) {
    try {
      names[c] = await existing(c);
    } catch (e) {
      problems.push(String(e?.message ?? e));
      names[c] = [];
    }
  }
  const workers = components.map((component) => ({ component, config: config[component], generated: null }));
  if (!base.problems.length) {
    const plan = planGenerated({ manifest, env, existing: names, deployed: components, ...secretsFor });
    problems.push(...plan.problems);
    for (const w of workers) w.generated = Object.keys(plan.put[w.component] ?? {});
  }
  return { workers, notDeployed: base.notDeployed, problems };
}

/**
 * { env, components, stagingOnly, held, manifest } (componentsFor's lists)
 * -> { workers: [{ component, secrets }], notDeployed: ["<c>.<NAME>"], problems }.
 * secrets: the manifest's rows for a deployed Worker, by name, in manifest
 * order (the generated-secret plan decides which are put; a row already
 * present isn't). notDeployed: rows of Workers this run leaves out, sorted.
 */
export function resolveRelease({ env, components, stagingOnly = [], held = [], manifest }) {
  if (!Array.isArray(components)) throw new Error("resolveRelease: components (the run's deploy list) is required");
  const absent = {};
  for (const c of held) absent[c] = "held";
  for (const c of stagingOnly) absent[c] = "staging-only";
  const problems = manifestProblems({ manifest, env, deployed: components, absent });
  const workers = components.map((component) => ({ component, secrets: (manifest.workers[component] ?? []).filter((r) => rowIn(r, env)).map((r) => r.name) }));
  const notDeployed = Object.entries(manifest.workers)
    .filter(([c]) => !components.includes(c))
    .flatMap(([c, rows]) => rows.filter((r) => rowIn(r, env)).map((r) => `${c}.${r.name}`))
    .sort();
  return { workers, notDeployed, problems };
}

function generatedPart(generated) {
  if (generated === null) return "generated secrets not planned (gaps below)";
  return generated.length ? `would write ${generated.join(", ")}` : "writes no generated secret";
}

/** The dry run's lines: one per Worker (names only), then each left-out row, each stand-in, then each problem. */
export function releaseLines(env, r) {
  const lines = r.workers.map((w) =>
    w.config !== undefined
      ? `${w.component}: ${w.config ? "config resolved" : "config has gaps (named below)"}; ${generatedPart(w.generated)}`
      : `${w.component}: deploys to ${env}${w.secrets.length ? `; its secrets, each made only if missing: ${w.secrets.join(", ")}` : ""}`,
  );
  for (const n of r.notDeployed) lines.push(`${n}: not deployed to ${env}; nothing generated`);
  for (const n of r.madeByRun ?? []) lines.push(`${n}: made by this run; a stand-in was used`);
  for (const l of r.standIns ?? []) lines.push(l);
  for (const p of r.problems) lines.push(`refused: ${p}`);
  return lines;
}
