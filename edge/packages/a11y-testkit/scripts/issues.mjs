// The nightly report job's one run: line (ACC-0003, acceptance 4, plan
// Approach 9 and 10). Reads the open issues, plans the upkeep with
// planIssues from both reader jobs' outputs and writes through the REST API
// with the job's GITHUB_TOKEN. Any API error fails the job. Plain Node with no
// install: it imports only the testkit's own erasable-syntax .ts files.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { BOT, planIssues } from "../src/issues.ts";
import { READERS } from "../src/results.ts";

const MAX_PAGES = 10;

function outcomes(env) {
  return READERS.map((reader) => {
    const p = reader.toUpperCase();
    return {
      reader,
      result: env[`${p}_RESULT`] || "missing",
      passed: env[`${p}_PASSED`] || undefined,
      failed: env[`${p}_FAILED`] || undefined,
      outside: env[`${p}_OUTSIDE`] || undefined,
      artifactUrl: env[`${p}_ARTIFACT_URL`] || undefined,
    };
  });
}

/** Returns the exit code. `fetch` and `log` are passed in so tests can stub them. */
export async function main(env, fetch, log) {
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  const api = env.GITHUB_API_URL || "https://api.github.com";
  const runUrl = env.RUN_URL || "";
  if (!token || !repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    log("issues.mjs: GITHUB_TOKEN and GITHUB_REPOSITORY are required");
    return 2;
  }
  const base = `${api}/repos/${repo}`;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json" };
  const call = async (method, url, body) => {
    const res = await fetch(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!res.ok) throw new Error(`${method} ${url.replace(base, "")} answered ${res.status}`);
    return res.json();
  };
  try {
    const open = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const batch = await call("GET", `${base}/issues?state=open&creator=${encodeURIComponent(BOT)}&per_page=100&page=${page}`);
      if (!Array.isArray(batch) || batch.length === 0) break;
      for (const i of batch) {
        if (i.pull_request) continue;
        open.push({ number: i.number, title: String(i.title ?? ""), body: String(i.body ?? ""), author: String(i.user?.login ?? "") });
      }
    }
    const plan = planIssues(open, outcomes(env), { url: runUrl });
    for (const line of plan.summary) log(line);
    for (const a of plan.actions) {
      if (a.kind === "open") {
        const made = await call("POST", `${base}/issues`, { title: a.title, body: a.body });
        log(`opened #${made.number}: ${a.title}`);
      } else if (a.kind === "comment") {
        await call("POST", `${base}/issues/${a.number}/comments`, { body: a.body });
        log(`commented on #${a.number}`);
      } else {
        await call("POST", `${base}/issues/${a.number}/comments`, { body: a.body });
        await call("PATCH", `${base}/issues/${a.number}`, { state: "closed", state_reason: "completed" });
        log(`closed #${a.number}`);
      }
    }
    if (plan.actions.length === 0) log("No issue changes.");
    return 0;
  } catch (e) {
    log(`issues.mjs: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = process.env.GITHUB_STEP_SUMMARY;
  const log = (line) => {
    process.stdout.write(`${line}\n`);
    if (summary) appendFileSync(summary, `${line}\n\n`);
  };
  process.exitCode = await main(process.env, globalThis.fetch, log);
}
