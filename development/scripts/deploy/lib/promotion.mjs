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

/** Commits whose deployment's latest status (GitHub lists newest first) is success. */
export function passedShas(deployments, statusesById) {
  const out = [];
  for (const d of deployments) {
    const latest = (statusesById[d.id] ?? [])[0];
    if (latest && latest.state === "success") out.push(d.sha);
  }
  return out;
}
