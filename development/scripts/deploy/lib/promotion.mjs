// The promotion rule (INFRA-0004, D-47): production takes only the newest
// commit on main whose staging-live job passed. Pure; the data comes from
// GitHub's commits and deployments APIs (github.mjs).

const SHA = /^[0-9a-f]{40}$/;

/**
 * sha: the commit this run would promote; history: main's commits, newest
 * first; passed: commits with a successful staging-live deployment.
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

// Only the workflow's own records count: a write collaborator (the agent
// account included) with Deployments write could otherwise create a
// staging-live deployment or a success status for an unchecked commit.
export const WORKFLOW_ACTOR = "github-actions[bot]";
const ours = (x) => x?.creator?.login === WORKFLOW_ACTOR;

/**
 * Commits whose deployment was created by the workflow and whose latest
 * status from the workflow (GitHub lists newest first) is success. Anyone
 * else's deployments and statuses are ignored.
 */
export function passedShas(deployments, statusesById) {
  const out = [];
  for (const d of deployments) {
    if (!ours(d)) continue;
    const latest = (statusesById[d.id] ?? []).find(ours);
    if (latest && latest.state === "success") out.push(d.sha);
  }
  return out;
}
