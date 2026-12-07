// The GitHub API reads the deploy needs (INFRA-0004), with the job's
// read-only GITHUB_TOKEN: main's newest commits and the staging-live
// deployments (the promotion rule), and a workflow's state (D-172: drift.yml
// must stay enabled).
const PAGE = 100;

export function ghApi({ token, repo, fetchImpl = globalThis.fetch, base = process.env.GITHUB_API_URL || "https://api.github.com" }) {
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo))) throw new Error("the GitHub API needs GITHUB_TOKEN and GITHUB_REPOSITORY");
  async function get(path) {
    const res = await fetchImpl(`${base}/repos/${repo}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } });
    if (!res.ok) throw new Error(`GitHub API GET /repos/${repo}${path.split("?")[0]} answered ${res.status}`);
    return res.json();
  }
  return {
    async mainHistory() {
      return (await get(`/commits?sha=main&per_page=${PAGE}`)).map((c) => c.sha);
    },
    async deploymentsWithStatuses(environment) {
      const deployments = await get(`/deployments?environment=${encodeURIComponent(environment)}&per_page=${PAGE}`);
      const statuses = {};
      for (const d of deployments) statuses[d.id] = await get(`/deployments/${d.id}/statuses?per_page=${PAGE}`);
      return { deployments, statuses };
    },
    async workflowState(file) {
      return (await get(`/actions/workflows/${encodeURIComponent(file)}`)).state;
    },
  };
}
