// The release dry run (PLAT-0021). Pure: what a run in env would deploy and
// the generated secrets each deployed Worker would get, by name only, and
// every gap in one list. PR 1 resolves it from the repo alone (deploy lists
// and the secrets manifest); the vars-level checks are the environments
// rules (var-names, var-placeholder and the rest, run by the gate).
import { manifestProblems, rowIn } from "./generated.mjs";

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

/** The dry run's lines: one per Worker (names only), then each left-out row, then each problem. */
export function releaseLines(env, r) {
  const lines = r.workers.map((w) => `${w.component}: deploys to ${env}${w.secrets.length ? `; its secrets, each made only if missing: ${w.secrets.join(", ")}` : ""}`);
  for (const n of r.notDeployed) lines.push(`${n}: not deployed to ${env}; nothing generated`);
  for (const p of r.problems) lines.push(`refused: ${p}`);
  return lines;
}
