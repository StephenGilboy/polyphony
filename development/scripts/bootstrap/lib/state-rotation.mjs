// The Owner's staging state rotation (OPS-0009, D-317): `bootstrap.sh
// --rotate staging-state [--abort]`. A fresh run rolls staging's read-only
// state token and writes it to staging-live and drift, makes the next
// passphrase and writes it to staging as TF_STATE_PASSPHRASE_NEXT (each
// shown once, after it is in GitHub), dispatches state-rotate.yml to
// re-encrypt staging's state, checks on this machine that the new pair reads
// the state, then promotes the new passphrase: staging-live, drift, staging
// last. Only then does it delete NEXT and the mode variable. A resume asks
// for the values the first run showed; --abort re-encrypts back. The steps
// that can stop half-way, and what a re-run does, are in the plan's crash
// table (development/backlog/plans/OPS-0009.md).
//
// The core takes its GitHub, Cloudflare, R2 and probe adapters as arguments,
// so it is tested with fakes; the real ones are at the bottom.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bucketName, newPassphrase, ROOTS, s3Credentials, tokenName } from "../../infra/lib/state-bootstrap.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const NEXT = "TF_STATE_PASSPHRASE_NEXT";
export const MODE = "POLYPHONY_STATE_ROTATE_MODE";
export const WORKFLOW = "state-rotate.yml";
export const READ_ONLY_TOKEN = tokenName("staging", "readOnly");
// Where staging's read-only credential lives, by name prefix.
const READ_ONLY_COPIES = [["staging-live", ""], ["drift", "STAGING_"]];
/** Where staging's passphrase lives, in the order it is promoted: staging last. */
export const PASSPHRASE_COPIES = Object.freeze([["staging-live", "TF_STATE_PASSPHRASE"], ["drift", "STAGING_TF_STATE_PASSPHRASE"], ["staging", "TF_STATE_PASSPHRASE"]]);
const EXPIRES_IN_DAYS = 90;
export const FIND_RUN_MS = 2 * 60 * 1000;
export const RUN_TIMEOUT_MS = 45 * 60 * 1000;
const POLL_MS = 10 * 1000;
// GitHub stamps created_at to the second, and two clocks never agree exactly.
const CLOCK_SLACK_MS = 10 * 1000;
// Every status a run has before it completes.
export const ACTIVE_STATUSES = Object.freeze(["queued", "in_progress", "pending", "requested", "waiting"]);
const FINISHED = /^(rewritten|done)\b/;
export const ALREADY_PROMOTED = "refused, already promoted";

const blank = (v) => typeof v !== "string" || v.trim() === "";
const later = (a, b) => typeof a === "string" && typeof b === "string" && Date.parse(a) > Date.parse(b);

/**
 * Everything checked before anything changes, every gap at once:
 * { problems, fresh, modeSet, token }. fresh: no NEXT in staging.
 */
export async function preflight({ gh, cf, probe, abort = false }) {
  const problems = [];
  let state = null;
  try {
    state = await gh.workflowState(WORKFLOW);
  } catch {
    problems.push(`${WORKFLOW} isn't on GitHub's main branch yet (OPS-0009 PR 1 must merge first)`);
  }
  if (state !== null && state !== "active") problems.push(`${WORKFLOW} is ${state}; enable it first`);
  const busy = await gh.stagingRunsActive();
  if (busy.length > 0) problems.push(`a staging deploy or rotation is running or queued (${busy.join(", ")}); wait for it to finish, so neither replaces the other in the deploy-staging queue`);
  let token = null;
  if (!abort) {
    token = await cf.findToken(READ_ONLY_TOKEN);
    if (!token) problems.push(`Cloudflare has no token named ${READ_ONLY_TOKEN}; run the bootstrap without --rotate first`);
    if (!(await probe.ready())) problems.push("tofu isn't fetched on this machine; run development/scripts/check.sh --only tools first");
  }
  const fresh = !(await gh.secretNames("staging")).includes(NEXT);
  const modeSet = (await gh.variableNames("staging")).includes(MODE);
  return { problems, fresh, modeSet, token };
}

/** Problems with staging's read-only credential: reads its own bucket only, writes nothing. */
export async function stagingFencing({ s3, creds }) {
  const own = bucketName("staging");
  const leaks = [];
  if (!(await s3.canRead(creds, own))) leaks.push(`${READ_ONLY_TOKEN} can't read ${own}`);
  if (await s3.canWrite(creds, own)) leaks.push(`${READ_ONLY_TOKEN} can write ${own}`);
  for (const other of ROOTS.filter((r) => r !== "staging")) if (await s3.canRead(creds, bucketName(other))) leaks.push(`${READ_ONLY_TOKEN} can read ${bucketName(other)}`);
  return leaks;
}

/**
 * The runs a dispatch may have made, earliest first: not listed before it,
 * created at or after it (less the clock slack). Never an older run that only
 * shows up in a later listing: an --abort that took an old forward run's
 * "rewritten" would delete NEXT while the state is under it. More than one
 * means another dispatch raced this one, and runJob says so.
 */
export function dispatchedRuns(runs, before, dispatchedAt) {
  const ours = runs.filter((r) => !before.has(r.id) && Date.parse(r.createdAt) >= dispatchedAt - CLOCK_SLACK_MS);
  return ours.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/**
 * Sets the mode, dispatches the workflow and waits for its run:
 * { found, conclusion, outcome, url, ambiguous }. A run not found within
 * FIND_RUN_MS, not finished within RUN_TIMEOUT_MS, or not the only run
 * started after the dispatch, is reported as such, with no conclusion.
 */
export async function runJob({ gh, mode, now, sleep, log }) {
  await gh.setVariable("staging", MODE, mode);
  const before = new Set((await gh.recentRuns(WORKFLOW)).map((r) => r.id));
  const start = now();
  await gh.dispatch(WORKFLOW);
  let run = null;
  while (run === null) {
    run = dispatchedRuns(await gh.recentRuns(WORKFLOW), before, start)[0] ?? null;
    if (run !== null) break;
    if (now() - start > FIND_RUN_MS) return { found: false, conclusion: null, outcome: null, url: null };
    await sleep(POLL_MS);
  }
  log(`${WORKFLOW} (${mode}): ${run.url}`);
  while (run.status !== "completed") {
    if (now() - start > RUN_TIMEOUT_MS) return { found: true, conclusion: null, outcome: null, url: run.url };
    await sleep(POLL_MS);
    run = await gh.run(run.id);
  }
  if (dispatchedRuns(await gh.recentRuns(WORKFLOW), before, start).length > 1) return { found: true, ambiguous: true, conclusion: null, outcome: null, url: run.url };
  return { found: true, conclusion: run.conclusion, outcome: await gh.runOutcome(run.id), url: run.url };
}

const jobSays = (job) => (!job.found ? `the ${WORKFLOW} run wasn't found within 2 minutes of the dispatch` : job.ambiguous ? `more than one ${WORKFLOW} run started after the dispatch, so which is this one's can't be told (${job.url})` : job.conclusion === null ? `the ${WORKFLOW} run didn't finish within 45 minutes (${job.url})` : `the ${WORKFLOW} run ended ${job.conclusion}${job.outcome ? `: "${job.outcome}"` : ""} (${job.url})`);

/**
 * The forward rotation. Returns { ok, lines }: the summary. Throws, with
 * nothing changed, when the pre-flight finds a gap.
 */
export async function rotateStagingState({ gh, cf, s3, probe, endpoint, ask, show, log, now = Date.now, sleep, makePassphrase = newPassphrase }) {
  const pf = await preflight({ gh, cf, probe });
  if (pf.problems.length > 0) throw new Error(`nothing was changed: ${pf.problems.join("; ")}`);
  const changed = [];
  let creds;
  let next;
  if (pf.fresh) {
    const value = await cf.rollToken(pf.token.id, { expiresInDays: EXPIRES_IN_DAYS });
    creds = s3Credentials({ id: pf.token.id, value });
    for (const [env, p] of READ_ONLY_COPIES) {
      await gh.setSecret(env, `${p}TF_STATE_R2_READONLY_ACCESS_KEY_ID`, creds.accessKeyId);
      await gh.setSecret(env, `${p}TF_STATE_R2_READONLY_SECRET_ACCESS_KEY`, creds.secretAccessKey);
    }
    changed.push(`rolled ${READ_ONLY_TOKEN} (the old value no longer works) and wrote it to staging-live and drift`);
    const leaks = await stagingFencing({ s3, creds });
    if (leaks.length > 0) throw new Error(`staging's read-only state credential is not fenced: ${leaks.join("; ")}; it is in GitHub already, so fix the token's policy, then re-run`);
    show(`staging's read-only state credential; keep it in your password store (a resume asks for it):\n  AWS_ACCESS_KEY_ID=${creds.accessKeyId}\n  AWS_SECRET_ACCESS_KEY=${creds.secretAccessKey}\n  AWS_ENDPOINT_URL_S3=${endpoint}`);
    next = makePassphrase();
    await gh.setSecret("staging", NEXT, next);
    changed.push(`wrote staging's ${NEXT}`);
    show(`staging's new state passphrase; store it now as TF_VAR_state_passphrase for staging (a resume asks for it):\n  TF_VAR_state_passphrase=${next}`);
    await gh.setVariable("staging", MODE, "forward");
  } else {
    log(`resuming: staging already holds ${NEXT} from an earlier run`);
    creds = { accessKeyId: await ask("staging's read-only AWS_ACCESS_KEY_ID", { hidden: true }), secretAccessKey: await ask("staging's read-only AWS_SECRET_ACCESS_KEY", { hidden: true }) };
    next = await ask("staging's new state passphrase, as the earlier run showed it (empty if you don't have it)", { hidden: true });
    if (blank(next)) return { ok: false, lines: ["FAILED: without the new passphrase this rotation can't finish; nothing was changed. Run --rotate staging-state --abort, then a fresh --rotate staging-state."] };
  }

  let reads = await probe.reads(creds, next);
  if (reads) log("the new passphrase already reads staging's state here; promoting it");
  else {
    const job = await runJob({ gh, mode: "forward", now, sleep, log });
    if (job.conclusion !== "success") return failed(changed, `${jobSays(job)}; nothing was promoted. Re-run --rotate staging-state to resume, or --rotate staging-state --abort`);
    reads = await probe.reads(creds, next);
    if (!reads) return failed(changed, `${jobSays(job)}, but the new passphrase and read-only credential don't read staging's state here; nothing was promoted. Check the values you typed and re-run, or --abort`);
  }
  for (const [env, name] of PASSPHRASE_COPIES) await gh.setSecret(env, name, next);
  changed.push("promoted the new passphrase to staging-live, drift and staging");
  await gh.deleteSecret("staging", NEXT);
  await gh.deleteVariable("staging", MODE);
  changed.push(`deleted ${NEXT} and ${MODE}`);
  for (const f of ["drift.yml", "deploy.yml"]) await gh.dispatch(f);
  return {
    ok: true,
    lines: [
      "OK: staging's state is under the new passphrase, and only the new pair reads it.",
      ...changed.map((c) => `  ${c}`),
      "  dispatched drift.yml and deploy.yml; deploy.yml waits at the production approval, which you leave waiting",
      "  deploy.yml's staging job puts staging's passphrase-derived secrets again (FU-605); until it finishes, an Owner sign-in live check can fail",
      "Next: with the two values you stored, run access-token.sh agent and access-token.sh owner (development/runbooks/staging-access.md).",
    ],
  };
}

function failed(changed, why) {
  return { ok: false, lines: [`FAILED: ${why}`, ...changed.map((c) => `  done before it stopped: ${c}`)] };
}

/**
 * --abort: re-encrypts staging's state back to the passphrase staging holds,
 * then deletes NEXT and the mode. Deletes nothing unless the job finished, or
 * the rotation had already promoted staging's copy.
 */
export async function abortStagingState({ gh, cf, probe, log, now = Date.now, sleep }) {
  const pf = await preflight({ gh, cf, probe, abort: true });
  if (pf.problems.length > 0) throw new Error(`nothing was changed: ${pf.problems.join("; ")}`);
  if (pf.fresh) {
    if (!pf.modeSet) return { ok: true, lines: ["OK: no rotation is in progress; nothing to abort."] };
    await gh.deleteVariable("staging", MODE);
    return { ok: true, lines: [`OK: no rotation was in progress; deleted the leftover ${MODE}.`] };
  }
  const nextAt = await gh.secretUpdatedAt("staging", NEXT);
  const job = await runJob({ gh, mode: "back", now, sleep, log });
  const finished = job.conclusion === "success" && FINISHED.test(job.outcome ?? "");
  const promoted = job.outcome === ALREADY_PROMOTED && later(await gh.secretUpdatedAt("staging", "TF_STATE_PASSPHRASE"), nextAt);
  if (!finished && !promoted) return { ok: false, lines: [`FAILED: ${jobSays(job)}; nothing was deleted. Run --rotate staging-state --abort again.`] };
  await gh.deleteSecret("staging", NEXT);
  await gh.deleteVariable("staging", MODE);
  if (promoted) {
    return { ok: true, lines: [`OK: the rotation had already finished: staging holds the new passphrase. Deleted ${NEXT} and ${MODE}.`, "If you don't hold the new passphrase, run a fresh --rotate staging-state now."] };
  }
  const lines = [`OK: staging's state is back under the passphrase staging holds (the job trusts its own probe: ${job.outcome}). Deleted ${NEXT} and ${MODE}.`];
  const stale = [];
  for (const [env, name] of PASSPHRASE_COPIES.filter(([e]) => e !== "staging")) if (later(await gh.secretUpdatedAt(env, name), nextAt)) stale.push(env);
  if (stale.length > 0) lines.push(`${stale.join(" and ")} already held the new passphrase, which no longer reads the state: run a fresh --rotate staging-state now to put one passphrase everywhere.`);
  else lines.push("A fresh --rotate staging-state can follow whenever you're ready.");
  return { ok: true, lines };
}

// ------------------------------------------------------------ real adapters

function ghCli(args, input) {
  const r = spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, out: r.stdout ?? "" };
}

/** The GitHub calls the rotation adds to the bootstrap's (gh, Stephen's admin login). */
export function rotationGh({ repo, run = ghCli }) {
  const api = (path, ...rest) => {
    const r = run(["api", ...rest, `repos/${repo}/${path}`]);
    if (r.status !== 0) throw new Error(`gh api ${path.split("?")[0]} failed`);
    return r.out;
  };
  // An Actions log holds terminal escape sequences. gh 2.106.1 refuses to
  // print them without this flag, and an older gh doesn't know it. Null when
  // neither works: forward then goes by the run's conclusion and its own
  // probe, and --abort deletes nothing.
  const jobLog = (id) => {
    for (const flag of [["--allow-escape-sequences"], []]) {
      const r = run(["api", ...flag, `repos/${repo}/actions/jobs/${id}/logs`]);
      if (r.status === 0) return r.out;
    }
    return null;
  };
  const json = (path) => JSON.parse(api(path) || "null");
  const runs = (file, query) => json(`actions/workflows/${file}/runs?${query}&per_page=20`)?.workflow_runs ?? [];
  const brief = (r) => ({ id: r.id, status: r.status, conclusion: r.conclusion ?? null, url: r.html_url, createdAt: r.created_at ?? null });
  return {
    secretUpdatedAt: async (env, name) => {
      const r = run(["api", `repos/${repo}/environments/${env}/secrets/${name}`]);
      return r.status === 0 ? (JSON.parse(r.out)?.updated_at ?? null) : null;
    },
    deleteVariable: async (env, name) => {
      const r = run(["variable", "delete", name, "--repo", repo, "--env", env]);
      if (r.status !== 0) throw new Error(`gh variable delete ${name} --env ${env} failed`);
    },
    dispatch: async (file) => {
      api(`actions/workflows/${file}/dispatches`, "--method", "POST", "-f", "ref=main");
    },
    recentRuns: async (file) => runs(file, "event=workflow_dispatch&branch=main").map(brief),
    run: async (id) => brief(json(`actions/runs/${id}`)),
    // The job's last "state-rotate: <outcome>" line, from its log, with no
    // terminal controls; null when the log can't be read.
    runOutcome: async (id) => {
      let found = null;
      for (const j of json(`actions/runs/${id}/jobs`)?.jobs ?? []) {
        const m = [...(jobLog(j.id) ?? "").matchAll(/state-rotate: (.+?)\r?$/gm)];
        if (m.length > 0) found = m[m.length - 1][1].replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\p{Cc}/gu, "").trim();
      }
      return found;
    },
    stagingRunsActive: async () => {
      const out = [];
      for (const file of ["deploy.yml", WORKFLOW]) for (const status of ACTIVE_STATUSES) for (const r of runs(file, `status=${status}`)) out.push(`${file} ${status} ${r.html_url}`);
      return out;
    },
  };
}

/**
 * The local probe: whether a read-only credential and passphrase read
 * staging's state, with the pinned tofu (state-probe.sh). Only the probe's
 * child gets the values, in its environment; it prints nothing.
 */
export function realProbe({ endpoint, env = process.env, run = spawnSync, repo = REPO }) {
  const script = join(repo, "development/scripts/bootstrap/lib/state-probe.sh");
  return {
    ready: async () => existsSync(join(repo, "target/gate/bin/tofu")) && existsSync(join(repo, "target/gate/providers")),
    reads: async (creds, passphrase) => {
      const child = { ...env };
      for (const n of Object.keys(child)) if (/^(BOOTSTRAP_|AWS_|TF_|CLOUDFLARE_)/.test(n)) delete child[n];
      Object.assign(child, { AWS_ACCESS_KEY_ID: creds.accessKeyId, AWS_SECRET_ACCESS_KEY: creds.secretAccessKey, AWS_ENDPOINT_URL_S3: endpoint, TF_VAR_state_passphrase: passphrase });
      return run("bash", [script], { env: child, stdio: "ignore" }).status === 0;
    },
  };
}
