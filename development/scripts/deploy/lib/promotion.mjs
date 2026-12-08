// The promotion rule (INFRA-0004, D-47, D-172): production takes only the
// newest commit on main whose staging-live job passed. Pure; the data comes
// from GitHub's commits and Actions APIs (github.mjs).

const SHA = /^[0-9a-f]{40}$/;

/**
 * sha: the commit this run would promote; history: main's commits, newest
 * first; passed: commits whose staging-live job passed (passedFromRuns).
 */
export function mayPromote({ sha, history, passed }) {
  if (!SHA.test(String(sha))) return { ok: false, reason: `${sha} is not a full commit SHA` };
  const at = history.indexOf(sha);
  if (at < 0) return { ok: false, reason: `${sha.slice(0, 12)} is not on main (among its newest ${history.length} commits)` };
  const ok = new Set(passed);
  if (!ok.has(sha)) return { ok: false, reason: `${sha.slice(0, 12)} has no passing staging-live run` };
  const newer = history.slice(0, at).find((c) => ok.has(c));
  if (newer) return { ok: false, reason: `${sha.slice(0, 12)} is older than ${newer.slice(0, 12)}, which passed staging-live; promote that one` };
  return { ok: true };
}

// What counts as "passed staging-live" is a job result in the Actions API, not
// a deployment record: any workflow with `deployments: write` (one the agent
// account pushes on a branch, before any PR exists) can create a deployment or
// a success status as github-actions[bot], but nobody can write a job's
// conclusion. A run counts only if it is a deploy.yml run (by workflow id and
// path) triggered by a push to main in this repository, and main is the
// default branch; a branch's runs carry its own head_branch, and a commit's
// push runs use that commit's own deploy.yml, so head_sha pins main's file.
export const DEPLOY_WORKFLOW = ".github/workflows/deploy.yml";
export const LIVE_JOB = "staging-live";
const MAIN = "main";
const PATHS = new Set([DEPLOY_WORKFLOW, `${DEPLOY_WORKFLOW}@${MAIN}`, `${DEPLOY_WORKFLOW}@refs/heads/${MAIN}`]);

function checkContext({ defaultBranch, workflow }) {
  if (defaultBranch !== MAIN) throw new Error(`the repository's default branch is ${defaultBranch}, not ${MAIN}; promotion refuses`);
  if (workflow?.path !== DEPLOY_WORKFLOW || !Number.isInteger(workflow?.id)) throw new Error(`the workflow read is ${workflow?.path}, not ${DEPLOY_WORKFLOW}; promotion refuses`);
}

/** A deploy.yml run triggered by a push to main in this repository. */
export function isMainPushRun(run, { repo, defaultBranch, workflow }) {
  checkContext({ defaultBranch, workflow });
  return (
    run?.workflow_id === workflow.id &&
    PATHS.has(run.path) &&
    run.event === "push" &&
    run.head_branch === MAIN &&
    run.repository?.full_name === repo &&
    run.head_repository?.full_name === repo &&
    SHA.test(String(run.head_sha))
  );
}

/**
 * Commits with a deploy.yml push run on main whose staging-live job (its
 * latest attempt) concluded success. runs: the workflow's runs; jobsByRun:
 * each run's jobs (filter=latest), by run id.
 */
export function passedFromRuns({ repo, defaultBranch, workflow, runs, jobsByRun }) {
  checkContext({ defaultBranch, workflow });
  const out = [];
  for (const run of runs) {
    if (!isMainPushRun(run, { repo, defaultBranch, workflow })) continue;
    const live = (jobsByRun[run.id] ?? [])
      .filter((j) => j.run_id === run.id && j.name === LIVE_JOB && j.head_sha === run.head_sha)
      .sort((a, b) => (b.run_attempt ?? 0) - (a.run_attempt ?? 0))[0];
    if (live?.conclusion === "success" && !out.includes(run.head_sha)) out.push(run.head_sha);
  }
  return out;
}
