// OPS-0009: the Owner's `--rotate staging-state [--abort]`, against a fake
// world: GitHub's staging secrets and variables, Cloudflare's read-only state
// token, R2, the local probe, and a fake state-rotate.yml that runs the real
// job core (deploy/lib/state-rotate.mjs) on an in-memory state. Every row of
// the plan's crash table is cut here and resumed or aborted. Security
// scenarios first (D-35).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { FORMS, rotate } from "../../../deploy/lib/state-rotate.mjs";
import { ACTIVE_STATUSES, FIND_RUN_MS, MODE, NEXT, READ_ONLY_TOKEN, abortStagingState, realProbe, rotateStagingState, rotationGh } from "../../../bootstrap/lib/state-rotation.mjs";
import { stagingStateRun } from "../../../bootstrap/lib/bootstrap.mjs";

const gen = (tag) => [tag, randomBytes(9).toString("hex")].join("-");
const sha = (v) => createHash("sha256").update(v).digest("hex");
const TOKEN_ID = "ro-token-id-fixture";
const STAGING_BUCKET = "polyphony-tfstate-staging";

class Cut extends Error {}

// A dispatched run is listed only from the listDelay-th listing after the
// dispatch, queued, and runs when it is first polled, as on GitHub. w.nextJob
// forces the next run's result ({ conclusion, outcome }, or "timeout": it
// never completes). w.staleRuns are older runs that show up in the list
// only after the dispatch.
function world({ planClean = true, workflow = "active", active = [], token = true, tofu = true, leaky = false, runAppears = true, listDelay = 2 } = {}) {
  const w = { t: Date.parse("2026-12-11T20:00:00Z"), events: [], shown: [], logs: [], runs: [], dispatched: [], answers: [], cut: null, planClean, nextJob: null, staleRuns: [], listings: 0 };
  const P1 = gen("p1");
  w.P1 = P1;
  w.tokenValue = gen("ro0");
  w.state = { name: "state", pass: P1 };
  const tick = () => new Date((w.t += 1000)).toISOString();
  const roCreds = () => ({ accessKeyId: TOKEN_ID, secretAccessKey: sha(w.tokenValue) });
  w.secrets = { staging: {}, "staging-live": {}, drift: {} };
  w.vars = { staging: {} };
  const put = (env, n, value) => (w.secrets[env][n] = { value, at: tick() });
  put("staging", "TF_STATE_PASSPHRASE", P1);
  put("staging-live", "TF_STATE_PASSPHRASE", P1);
  put("drift", "STAGING_TF_STATE_PASSPHRASE", P1);
  for (const [env, p] of [["staging-live", ""], ["drift", "STAGING_"]]) {
    put(env, `${p}TF_STATE_R2_READONLY_ACCESS_KEY_ID`, TOKEN_ID);
    put(env, `${p}TF_STATE_R2_READONLY_SECRET_ACCESS_KEY`, sha(w.tokenValue));
  }
  const hit = (label) => {
    w.events.push(label);
    if (w.cut && w.cut(label)) {
      w.cut = null;
      throw new Cut(`cut at ${label}`);
    }
  };
  w.value = (env, n) => w.secrets[env][n]?.value;
  w.readsAs = (pass) => w.state.name === "state" && w.state.pass === pass;
  w.credsValid = (c) => c.accessKeyId === TOKEN_ID && c.secretAccessKey === sha(w.tokenValue);

  // state-rotate.yml: the real job core with staging's secrets and variable.
  const job = async () => {
    const passes = { current: w.value("staging", "TF_STATE_PASSPHRASE"), next: w.value("staging", NEXT) };
    const reads = (f) => FORMS[f].name === w.state.name && passes[FORMS[f].pass] === w.state.pass;
    const tofuFake = {
      reads: async (f) => reads(f),
      plan: async (f) => (reads(f) ? ((typeof w.planClean === "function" ? w.planClean(f) : w.planClean) ? "clean" : "changes") : "error"),
      rewrite: async (from, to) => {
        if (!reads(from) || FORMS[from].name === FORMS[to].name) return false;
        w.state = { name: FORMS[to].name, pass: passes[FORMS[to].pass] };
        return true;
      },
    };
    const r = await rotate({ mode: w.vars.staging[MODE], passes, derived: [], tofu: tofuFake, log: () => {} });
    return { conclusion: r.code === 0 ? "success" : "failure", outcome: r.line };
  };

  w.gh = {
    workflowState: async (file) => {
      if (file === "state-rotate.yml" && workflow === null) throw new Error("404");
      return file === "state-rotate.yml" ? workflow : "active";
    },
    stagingRunsActive: async () => active,
    secretNames: async (env) => Object.keys(w.secrets[env]),
    variableNames: async (env) => Object.keys(w.vars[env] ?? {}),
    secretUpdatedAt: async (env, n) => w.secrets[env][n]?.at ?? null,
    setSecret: async (env, n, v) => {
      hit(`setSecret ${env} ${n}`);
      put(env, n, v);
    },
    deleteSecret: async (env, n) => {
      hit(`deleteSecret ${env} ${n}`);
      delete w.secrets[env][n];
    },
    setVariable: async (env, n, v) => {
      hit(`setVariable ${env} ${n} ${v}`);
      w.vars[env][n] = v;
    },
    deleteVariable: async (env, n) => {
      hit(`deleteVariable ${env} ${n}`);
      delete w.vars[env][n];
    },
    dispatch: async (file) => {
      hit(`dispatch ${file}`);
      w.dispatched.push(file);
      if (file !== "state-rotate.yml" || !runAppears) return;
      const id = 100 + w.runs.length;
      w.runs.push({ id, status: "queued", conclusion: null, url: `https://example.test/runs/${id}`, createdAt: new Date(w.t).toISOString(), listedFrom: w.listings + listDelay, forced: w.nextJob });
      w.nextJob = null;
      for (const r of w.staleRuns) w.runs.push({ ...r, listedFrom: 0 });
      w.staleRuns = [];
    },
    recentRuns: async () => {
      w.listings += 1;
      return w.runs
        .filter((r) => r.listedFrom <= w.listings)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map(({ id, status, conclusion, url, createdAt }) => ({ id, status, conclusion, url, createdAt }));
    },
    run: async (id) => {
      const r = w.runs.find((x) => x.id === id);
      if (r.status !== "completed" && r.forced !== "timeout") Object.assign(r, { status: "completed" }, r.forced ?? (await job()));
      else if (r.forced === "timeout") r.status = "in_progress";
      return r;
    },
    runOutcome: async (id) => w.runs.find((r) => r.id === id)?.outcome ?? null,
  };
  w.cf = {
    findToken: async (name) => (token && name === READ_ONLY_TOKEN ? { id: TOKEN_ID } : null),
    rollToken: async (id, opts) => {
      hit(`rollToken ${id} ${opts.expiresInDays}`);
      w.tokenValue = gen("ro");
      return w.tokenValue;
    },
  };
  w.s3 = {
    canRead: async (c, bucket) => w.credsValid(c) && (bucket === STAGING_BUCKET || leaky),
    canWrite: async () => false,
  };
  w.probe = {
    ready: async () => tofu,
    reads: async (c, pass) => (w.events.push("probe"), w.credsValid(c) && w.readsAs(pass)),
  };
  w.ports = () => ({
    gh: w.gh,
    cf: w.cf,
    s3: w.s3,
    probe: w.probe,
    endpoint: ENDPOINT,
    ask: async (prompt, opts) => {
      assert.equal(opts?.hidden, true, `asked in the clear: ${prompt}`);
      if (w.answers.length === 0) throw new Error(`unexpected question: ${prompt}`);
      return w.answers.shift();
    },
    show: (text) => (w.events.push("show"), w.shown.push(text)),
    log: (l) => w.logs.push(l),
    now: () => w.t,
    sleep: async (ms) => {
      w.t += ms;
    },
  });
  w.roCreds = roCreds;
  return w;
}

const ENDPOINT = "https://acct.r2.example.test";

// The values a fresh run showed: { creds, next }.
function fromShown(w) {
  const all = w.shown.join("\n");
  return {
    accessKeyId: /AWS_ACCESS_KEY_ID=(\S+)/.exec(all)?.[1],
    secretAccessKey: /AWS_SECRET_ACCESS_KEY=(\S+)/.exec(all)?.[1],
    next: /TF_VAR_state_passphrase=(\S+)/.exec(all)?.[1],
  };
}
const resumeWith = (w, v) => w.answers.push(v.accessKeyId, v.secretAccessKey, v.next);
const cutRun = async (w, label) => {
  w.cut = (l) => l === label;
  await assert.rejects(rotateStagingState(w.ports()), Cut);
};

// One passphrase everywhere, it reads the state alone, nothing left over.
function settled(w, pass) {
  for (const [env, n] of [["staging", "TF_STATE_PASSPHRASE"], ["staging-live", "TF_STATE_PASSPHRASE"], ["drift", "STAGING_TF_STATE_PASSPHRASE"]]) assert.equal(w.value(env, n), pass, `${env} ${n}`);
  assert.ok(w.readsAs(pass), "the passphrase reads the state under the name state");
  assert.equal(w.value("staging", NEXT), undefined, "NEXT is gone");
  assert.equal(w.vars.staging[MODE], undefined, "the mode is gone");
}

// ---------------------------------------------------------------- security

test("security: given a fresh run, each value is shown once and only after it is in GitHub, and no log or summary line holds one", async () => {
  const w = world();
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, true, r.lines.join("\n"));
  const v = fromShown(w);
  assert.equal(w.shown.length, 2);
  const at = (label) => w.events.indexOf(label);
  assert.ok(at("setSecret drift STAGING_TF_STATE_R2_READONLY_SECRET_ACCESS_KEY") < w.events.indexOf("show"), "the credential is in GitHub before it is shown");
  assert.ok(at(`setSecret staging ${NEXT}`) < w.events.lastIndexOf("show"), "NEXT is in GitHub before it is shown");
  for (const l of [...w.logs, ...r.lines]) for (const s of [v.next, v.secretAccessKey, w.P1]) assert.ok(!l.includes(s), l);
});

test("given a finished rotation, the summary says staging's deploy puts the derived secrets again and an Owner sign-in check can fail until then (FU-605)", async () => {
  const w = world();
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, true, r.lines.join("\n"));
  assert.match(r.lines.join("\n"), /staging job puts staging's passphrase-derived secrets again \(FU-605\); until it finishes, an Owner sign-in live check can fail/);
});

test("given a fresh run, the credential it shows carries staging's state endpoint, so the stored values alone run access-token.sh", async () => {
  const w = world();
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, true, r.lines.join("\n"));
  assert.match(w.shown[0], new RegExp(`^  AWS_ENDPOINT_URL_S3=${ENDPOINT.replaceAll(".", "\\.")}$`, "m"));
});

test("security: given gaps, the pre-flight lists every one at once and nothing changes", async () => {
  const w = world({ workflow: null, active: ["deploy.yml queued https://example.test/1"], token: false, tofu: false });
  await assert.rejects(rotateStagingState(w.ports()), (e) => {
    for (const re of [/state-rotate\.yml isn't on GitHub's main branch/, /running or queued \(deploy\.yml queued/, new RegExp(`no token named ${READ_ONLY_TOKEN}`), /tofu isn't fetched/, /^nothing was changed/]) assert.match(e.message, re);
    return true;
  });
  assert.deepEqual(w.events, []);
});

test("security: given a deploy-staging run queued, it refuses before anything changes; given the workflow disabled, likewise", async () => {
  for (const opts of [{ active: ["state-rotate.yml in_progress https://example.test/2"] }, { workflow: "disabled_manually" }]) {
    const w = world(opts);
    await assert.rejects(rotateStagingState(w.ports()), /nothing was changed/);
    assert.deepEqual(w.events, []);
  }
});

test("security: given the rolled credential can read another root's bucket, the run stops before making a passphrase", async () => {
  const w = world({ leaky: true });
  await assert.rejects(rotateStagingState(w.ports()), /not fenced: .*can read polyphony-tfstate-production/);
  assert.equal(w.value("staging", NEXT), undefined);
  assert.equal(w.shown.length, 0);
});

test("security: given the run, the old read-only credential and the old passphrase read nothing afterwards", async () => {
  const w = world();
  const old = w.roCreds();
  await rotateStagingState(w.ports());
  assert.equal(w.credsValid(old), false, "the roll invalidated the old value");
  assert.equal(w.readsAs(w.P1), false);
});

test("security: given --abort, it deletes NEXT only after the job finished, and any other outcome deletes nothing", async () => {
  const w = world();
  await cutRun(w, "dispatch state-rotate.yml");
  w.planClean = false;
  w.state = { name: "nothing", pass: "" };
  const r = await abortStagingState(w.ports());
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /^FAILED: the state-rotate\.yml run ended failure: "failed: neither passphrase reads/);
  assert.ok(w.value("staging", NEXT), "NEXT kept");
  assert.equal(w.vars.staging[MODE], "back", "the mode stays for the next --abort");
});

test("security: given an older run that only shows up in GitHub's list after the dispatch, --abort never takes its result for its own run", async () => {
  const w = world();
  await cutRun(w, "setSecret staging-live TF_STATE_PASSPHRASE");
  // The forward job ran; the state is under NEXT. Its run is old news now.
  const forward = w.runs[0];
  w.runs = [];
  w.staleRuns = [{ ...forward, id: 7, createdAt: new Date(w.t - 60 * 1000).toISOString() }];
  w.nextJob = { conclusion: "cancelled", outcome: null };
  const r = await abortStagingState(w.ports());
  assert.equal(r.ok, false, r.lines.join("\n"));
  assert.match(r.lines[0], /ended cancelled/);
  assert.ok(w.value("staging", NEXT), "NEXT, the only passphrase that reads the state, is kept");
  assert.ok(w.readsAs(w.value("staging", NEXT)), "the state is still under NEXT");
});

test("security: given a finished run already listed before the dispatch but stamped after it (this clock behind GitHub's), --abort ignores it and waits for its own run", async () => {
  const w = world();
  await cutRun(w, "setSecret staging-live TF_STATE_PASSPHRASE");
  const forward = w.runs[0];
  w.runs = [{ ...forward, id: 8, status: "completed", conclusion: "success", outcome: "rewritten", createdAt: new Date(w.t + 5000).toISOString(), listedFrom: 0 }];
  w.nextJob = { conclusion: "cancelled", outcome: null };
  const r = await abortStagingState(w.ports());
  assert.equal(r.ok, false, r.lines.join("\n"));
  assert.match(r.lines[0], /ended cancelled/);
  assert.ok(w.value("staging", NEXT), "NEXT kept");
  assert.ok(w.readsAs(w.value("staging", NEXT)), "the state is still under NEXT");
});

test("security: given two runs start after the dispatch, --abort can't tell which is its own, so it deletes nothing", async () => {
  const w = world();
  await cutRun(w, "dispatch state-rotate.yml");
  w.staleRuns = [{ id: 9, status: "completed", conclusion: "success", outcome: "rewritten", url: "https://example.test/runs/9", createdAt: new Date(w.t + 1000).toISOString() }];
  const r = await abortStagingState(w.ports());
  assert.equal(r.ok, false, r.lines.join("\n"));
  assert.match(r.lines[0], /more than one state-rotate\.yml run started after the dispatch/);
  assert.ok(w.value("staging", NEXT), "NEXT kept");
  assert.ok(!w.events.some((e) => e.startsWith("delete")), w.events.join("\n"));
});

const ABORT_OUTCOMES = [
  // [name, job result, staging's copy newer than NEXT, deletes]
  ["rewritten", { conclusion: "success", outcome: "rewritten" }, false, true],
  ["done", { conclusion: "success", outcome: "done, already rewritten" }, false, true],
  ["rewritten with plan changes", { conclusion: "success", outcome: "rewritten; the plan shows changes, the next deploy applies them" }, false, true],
  ["already promoted, staging newer", { conclusion: "failure", outcome: "refused, already promoted" }, true, true],
  ["already promoted, staging older", { conclusion: "failure", outcome: "refused, already promoted" }, false, false],
  ["a deploy_init refusal", { conclusion: "failure", outcome: "refused, nothing changed: TF_STATE_PASSPHRASE_NEXT is not set" }, false, false],
  ["a refusal, staging newer", { conclusion: "failure", outcome: "refused, nothing changed: TF_STATE_PASSPHRASE_NEXT is not set" }, true, false],
  ["rewritten but the run failed", { conclusion: "failure", outcome: "rewritten" }, false, false],
  ["cancelled", { conclusion: "cancelled", outcome: null }, false, false],
  ["success with no line", { conclusion: "success", outcome: null }, false, false],
  ["timed out", "timeout", false, false],
  ["not found", "not found", false, false],
];
for (const [name, result, stagingNewer, deletes] of ABORT_OUTCOMES) {
  test(`security: given --abort whose job ends "${name}", it ${deletes ? "deletes NEXT, then the mode" : "deletes nothing"}`, async () => {
    const w = world({ runAppears: result !== "not found" });
    await cutRun(w, "dispatch state-rotate.yml");
    const nextAt = Date.parse(w.secrets.staging[NEXT].at);
    w.secrets.staging.TF_STATE_PASSPHRASE.at = new Date(nextAt + (stagingNewer ? 5000 : -5000)).toISOString();
    if (result !== "not found") w.nextJob = result;
    const r = await abortStagingState(w.ports());
    assert.equal(r.ok, deletes, r.lines.join("\n"));
    if (deletes) {
      assert.equal(w.value("staging", NEXT), undefined);
      assert.equal(w.vars.staging[MODE], undefined);
      assert.ok(w.events.indexOf(`deleteSecret staging ${NEXT}`) < w.events.indexOf(`deleteVariable staging ${MODE}`), "NEXT goes before the mode");
    } else {
      assert.ok(w.value("staging", NEXT), "NEXT kept");
      assert.equal(w.vars.staging[MODE], "back", "the mode stays for the next --abort");
      assert.ok(!w.events.some((e) => e.startsWith("delete")), w.events.join("\n"));
    }
  });
}

test("security: given forward rewrites but then sees an unclean plan, its failure promotes nothing, and a resume promotes", async () => {
  const w = world({ planClean: (form) => form === "A" });
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /^FAILED: the state-rotate\.yml run ended failure: "failed: rewritten, but/);
  assert.equal(w.value("staging", "TF_STATE_PASSPHRASE"), w.P1, "nothing promoted");
  assert.equal(w.value("staging-live", "TF_STATE_PASSPHRASE"), w.P1);
  const v = fromShown(w);
  assert.ok(w.readsAs(v.next), "the state is at C, under the new passphrase");
  resumeWith(w, v);
  const jobs = () => w.dispatched.filter((f) => f === "state-rotate.yml").length;
  const before = jobs();
  assert.equal((await rotateStagingState(w.ports())).ok, true);
  assert.equal(jobs(), before, "the resume promotes on its own probe, without the job");
  settled(w, v.next);
});

test("given an --abort cut before NEXT is deleted, or between NEXT and the mode, --abort again settles and a fresh run follows", async () => {
  for (const label of [`deleteSecret staging ${NEXT}`, `deleteVariable staging ${MODE}`]) {
    const w = world();
    await cutRun(w, "dispatch state-rotate.yml");
    w.cut = (l) => l === label;
    await assert.rejects(abortStagingState(w.ports()), Cut);
    const r = await abortStagingState(w.ports());
    assert.equal(r.ok, true, r.lines.join("\n"));
    assert.equal(w.value("staging", NEXT), undefined);
    assert.equal(w.vars.staging[MODE], undefined);
    assert.ok(w.readsAs(w.P1), `${label}: back under the old passphrase`);
    w.shown = [];
    assert.equal((await rotateStagingState(w.ports())).ok, true);
    settled(w, fromShown(w).next);
  }
});

// -------------------------------------------------------------- acceptance

test("given a fresh run, staging's state ends under a new passphrase everywhere, with a rolled read-only credential, and drift and deploy are dispatched", async () => {
  const w = world();
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, true, r.lines.join("\n"));
  const v = fromShown(w);
  settled(w, v.next);
  assert.notEqual(v.next, w.P1);
  assert.equal(w.value("staging-live", "TF_STATE_R2_READONLY_SECRET_ACCESS_KEY"), v.secretAccessKey);
  assert.equal(w.value("drift", "STAGING_TF_STATE_R2_READONLY_SECRET_ACCESS_KEY"), v.secretAccessKey);
  assert.equal(v.accessKeyId, TOKEN_ID, "the same key id: a roll, not a new token");
  assert.ok(w.events.includes(`rollToken ${TOKEN_ID} 90`), "the roll resets the 90-day expiry");
  assert.deepEqual(w.dispatched, ["state-rotate.yml", "drift.yml", "deploy.yml"]);
  const promote = ["staging-live TF_STATE_PASSPHRASE", "drift STAGING_TF_STATE_PASSPHRASE", "staging TF_STATE_PASSPHRASE"].map((x) => w.events.indexOf(`setSecret ${x}`));
  assert.deepEqual([...promote].sort((a, b) => a - b), promote, "staging is promoted last");
  assert.ok(promote[2] < w.events.indexOf(`deleteSecret staging ${NEXT}`), "NEXT goes after staging's copy");
  assert.ok(w.events.indexOf(`deleteSecret staging ${NEXT}`) < w.events.indexOf(`deleteVariable staging ${MODE}`), "then the mode");
  assert.match(r.lines.at(-1), /access-token\.sh agent and access-token\.sh owner/);
});

test("given a run cut after the roll, before the read-only writes, a fresh run rolls and writes again", async () => {
  const w = world();
  await cutRun(w, "setSecret staging-live TF_STATE_R2_READONLY_ACCESS_KEY_ID");
  assert.equal(w.value("staging", NEXT), undefined);
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, true, r.lines.join("\n"));
  settled(w, fromShown(w).next);
});

test("given a run cut after NEXT is written, before the job, a resume asks for the stored values and finishes", async () => {
  const w = world();
  await cutRun(w, "dispatch state-rotate.yml");
  const v = fromShown(w);
  resumeWith(w, v);
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, true, r.lines.join("\n"));
  settled(w, v.next);
  assert.ok(!w.events.slice(w.events.indexOf("dispatch state-rotate.yml") + 1).some((e) => e.startsWith("rollToken")), "a resume never rolls");
});

test("given the job refuses (staging's plan isn't clean), nothing is promoted, and a resume after a deploy finishes", async () => {
  const w = world({ planClean: false });
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /^FAILED: the state-rotate\.yml run ended failure: "refused, nothing changed: staging's plan isn't clean.*nothing was promoted/);
  assert.equal(w.value("staging", "TF_STATE_PASSPHRASE"), w.P1);
  assert.ok(w.readsAs(w.P1));
  const v = fromShown(w);
  w.planClean = true;
  resumeWith(w, v);
  assert.equal((await rotateStagingState(w.ports())).ok, true);
  settled(w, v.next);
});

test("given a run cut after the job, before promotion, a resume promotes without dispatching the job again", async () => {
  const w = world();
  await cutRun(w, "setSecret staging-live TF_STATE_PASSPHRASE");
  const v = fromShown(w);
  resumeWith(w, v);
  const jobs = w.dispatched.filter((f) => f === "state-rotate.yml").length;
  assert.equal((await rotateStagingState(w.ports())).ok, true);
  assert.equal(w.dispatched.filter((f) => f === "state-rotate.yml").length, jobs);
  settled(w, v.next);
});

test("given a run cut mid-promotion, a resume writes the rest; --abort instead returns the state and says the promoted copies are stale, and a fresh run then settles", async () => {
  const resumed = world();
  await cutRun(resumed, "setSecret staging TF_STATE_PASSPHRASE");
  const v = fromShown(resumed);
  resumeWith(resumed, v);
  assert.equal((await rotateStagingState(resumed.ports())).ok, true);
  settled(resumed, v.next);

  const w = world();
  await cutRun(w, "setSecret staging TF_STATE_PASSPHRASE");
  const a = await abortStagingState(w.ports());
  assert.equal(a.ok, true, a.lines.join("\n"));
  assert.ok(w.readsAs(w.P1), "back under staging's passphrase");
  assert.match(a.lines.join("\n"), /staging-live and drift already held the new passphrase.*run a fresh --rotate staging-state now/);
  assert.equal(w.value("staging", NEXT), undefined);
  w.shown.length = 0;
  assert.equal((await rotateStagingState(w.ports())).ok, true);
  settled(w, fromShown(w).next);
});

test("given a run cut after staging's copy, a resume only deletes NEXT and the mode; --abort instead says the rotation had finished, and a fresh run then settles", async () => {
  const resumed = world();
  await cutRun(resumed, `deleteSecret staging ${NEXT}`);
  const v = fromShown(resumed);
  resumeWith(resumed, v);
  const jobs = resumed.dispatched.length;
  assert.equal((await rotateStagingState(resumed.ports())).ok, true);
  assert.deepEqual(resumed.dispatched.slice(jobs), ["drift.yml", "deploy.yml"], "no job: the probe passes");
  settled(resumed, v.next);

  const w = world();
  await cutRun(w, `deleteSecret staging ${NEXT}`);
  const a = await abortStagingState(w.ports());
  assert.equal(a.ok, true, a.lines.join("\n"));
  assert.match(a.lines.join("\n"), /the rotation had already finished.*\n.*run a fresh --rotate staging-state now/);
  assert.equal(w.value("staging", NEXT), undefined);
  assert.equal(w.vars.staging[MODE], undefined);
  w.shown.length = 0;
  assert.equal((await rotateStagingState(w.ports())).ok, true);
  settled(w, fromShown(w).next);
});

test("given the Owner didn't store the new passphrase, --abort re-encrypts back and the rotation can start again", async () => {
  const w = world();
  await cutRun(w, "setSecret staging-live TF_STATE_PASSPHRASE");
  assert.ok(w.readsAs(fromShown(w).next), "the job had rewritten the state");
  const a = await abortStagingState(w.ports());
  assert.equal(a.ok, true, a.lines.join("\n"));
  assert.ok(w.readsAs(w.P1));
  assert.equal(w.value("staging", NEXT), undefined);
  assert.match(a.lines.join("\n"), /A fresh --rotate staging-state can follow/);
  w.shown.length = 0;
  assert.equal((await rotateStagingState(w.ports())).ok, true);
  settled(w, fromShown(w).next);
});

test("given --abort with no NEXT, it deletes a leftover mode and says so, or says there is nothing to abort", async () => {
  const w = world();
  w.vars.staging[MODE] = "forward";
  const r = await abortStagingState(w.ports());
  assert.equal(r.ok, true);
  assert.match(r.lines[0], /deleted the leftover POLYPHONY_STATE_ROTATE_MODE/);
  assert.equal(w.vars.staging[MODE], undefined);
  assert.match((await abortStagingState(w.ports())).lines[0], /nothing to abort/);
  assert.deepEqual(w.dispatched, []);
});

test("given a resume without the new passphrase, nothing changes and it points at --abort", async () => {
  const w = world();
  await cutRun(w, "dispatch state-rotate.yml");
  const v = fromShown(w);
  const before = w.events.length;
  resumeWith(w, { ...v, next: "" });
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /--abort/);
  assert.deepEqual(w.events.slice(before), []);
});

test("given a mistyped passphrase on resume, the job still finishes from GitHub's copy, but nothing is promoted", async () => {
  const w = world();
  await cutRun(w, "dispatch state-rotate.yml");
  const v = fromShown(w);
  resumeWith(w, { ...v, next: `${v.next}x` });
  const r = await rotateStagingState(w.ports());
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /don't read staging's state here; nothing was promoted/);
  assert.equal(w.value("staging", "TF_STATE_PASSPHRASE"), w.P1);
  assert.ok(w.readsAs(v.next), "the state is at C; a correct resume promotes it");
  resumeWith(w, v);
  assert.equal((await rotateStagingState(w.ports())).ok, true);
  settled(w, v.next);
});

test("given the dispatched run never appears, it fails after 2 minutes and promotes nothing", async () => {
  const w = world({ runAppears: false });
  let dispatchedAt = null;
  const d = w.gh.dispatch;
  w.gh.dispatch = async (f) => ((dispatchedAt ??= f === "state-rotate.yml" ? w.t : null), d(f));
  const r = await rotateStagingState(w.ports());
  assert.ok(w.t - dispatchedAt >= FIND_RUN_MS && w.t - dispatchedAt < FIND_RUN_MS + 30 * 1000, `waited ${w.t - dispatchedAt} ms`);
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /wasn't found within 2 minutes.*nothing was promoted/);
  assert.equal(w.value("staging", "TF_STATE_PASSPHRASE"), w.P1);
});

test("given the arguments, --rotate staging-state runs alone and --abort only with it", () => {
  assert.equal(stagingStateRun(["staging-state"], false), "rotate");
  assert.equal(stagingStateRun(["staging-state"], true), "abort");
  assert.equal(stagingStateRun([], false), null);
  assert.equal(stagingStateRun(["owner-totp"], false), null);
  assert.throws(() => stagingStateRun(["staging-state", "owner-totp"], false), /runs alone/);
  assert.throws(() => stagingStateRun([], true), /--abort goes only with --rotate staging-state/);
});

// ------------------------------------------------------------ real adapters

test("security: given the local probe, only its child gets the credential and passphrase, without the bootstrap's own tokens", async () => {
  const calls = [];
  const env = { PATH: "/usr/bin", BOOTSTRAP_CF_TOKEN: gen("cf"), CLOUDFLARE_API_TOKEN: gen("cf"), AWS_PROFILE: "x", TF_ENCRYPTION: "y", HOME: "/home/x" };
  const p = realProbe({ endpoint: "https://acct.r2.example.test", env, run: (cmd, args, opts) => (calls.push({ cmd, args, opts }), { status: 0 }), repo: "/repo" });
  const pass = gen("pass");
  assert.equal(await p.reads({ accessKeyId: "id", secretAccessKey: "sk" }, pass), true);
  const c = calls[0];
  assert.deepEqual([c.cmd, c.args], ["bash", ["/repo/development/scripts/bootstrap/lib/state-probe.sh"]]);
  assert.equal(c.opts.stdio, "ignore", "the probe's output (the state) is never shown");
  assert.deepEqual(
    Object.fromEntries(Object.entries(c.opts.env).sort()),
    Object.fromEntries(Object.entries({ PATH: "/usr/bin", HOME: "/home/x", AWS_ACCESS_KEY_ID: "id", AWS_SECRET_ACCESS_KEY: "sk", AWS_ENDPOINT_URL_S3: "https://acct.r2.example.test", TF_VAR_state_passphrase: pass }).sort()),
  );
  assert.ok(!c.args.join(" ").includes(pass), "never in argv");
});

test("given the job's log, runOutcome reads its last state-rotate line; stagingRunsActive lists both workflows' queued and running runs", async () => {
  const seen = [];
  const run = (args) => {
    const path = args.at(-1);
    seen.push(args.join(" "));
    if (path.endsWith("/actions/runs/7/jobs")) return { status: 0, out: JSON.stringify({ jobs: [{ id: 70 }] }) };
    if (path.endsWith("/actions/jobs/70/logs")) return { status: 0, out: "2026-12-11T20:00:01.0Z state-rotate: state is in form A\r\n2026-12-11T20:00:09.0Z state-rotate: rewritten\r\n2026-12-11T20:00:10.0Z Post job cleanup.\n" };
    if (/workflows\/deploy\.yml\/runs\?status=queued/.test(path)) return { status: 0, out: JSON.stringify({ workflow_runs: [{ id: 1, html_url: "https://example.test/1" }] }) };
    if (/\/runs\?status=/.test(path)) return { status: 0, out: JSON.stringify({ workflow_runs: [] }) };
    if (/workflows\/state-rotate\.yml\/runs\?event=workflow_dispatch&branch=main&/.test(path)) return { status: 0, out: JSON.stringify({ workflow_runs: [{ id: 9, status: "queued", html_url: "https://example.test/9", created_at: "2026-12-11T20:00:00Z" }] }) };
    if (path.endsWith("/dispatches")) return { status: 0, out: "" };
    throw new Error(`unexpected ${path}`);
  };
  const g = rotationGh({ repo: "o/r", run });
  assert.equal(await g.runOutcome(7), "rewritten");
  assert.deepEqual(await g.stagingRunsActive(), ["deploy.yml queued https://example.test/1"]);
  for (const file of ["deploy.yml", "state-rotate.yml"]) for (const status of ["queued", "in_progress", "pending", "requested", "waiting"]) assert.ok(seen.some((c) => c.includes(`workflows/${file}/runs?status=${status}&`)), `${file} ${status}`);
  assert.deepEqual(ACTIVE_STATUSES, ["queued", "in_progress", "pending", "requested", "waiting"]);
  assert.deepEqual(await g.recentRuns("state-rotate.yml"), [{ id: 9, status: "queued", conclusion: null, url: "https://example.test/9", createdAt: "2026-12-11T20:00:00Z" }], "only main's dispatched runs, with their creation time");
  await g.dispatch("state-rotate.yml");
  assert.ok(seen.includes("api --method POST -f ref=main repos/o/r/actions/workflows/state-rotate.yml/dispatches"), seen.join("\n"));
});

// gh 2.106.1 refuses to print a response with terminal escape sequences, and
// an Actions log always has them; an older gh doesn't know the flag.
const LOG = "2026-12-11T23:49:01.0Z \u001b[36;1mdevelopment/scripts/deploy/state-rotate.sh\u001b[0m\n2026-12-11T23:49:09.0Z state-rotate: rewritten\n";
const ghThatPrintsLogs = (accepts) => (args) => {
  if (args.at(-1).endsWith("/actions/runs/7/jobs")) return { status: 0, out: JSON.stringify({ jobs: [{ id: 70 }] }) };
  if (args.at(-1).endsWith("/actions/jobs/70/logs")) return accepts(args.includes("--allow-escape-sequences")) ? { status: 0, out: LOG } : { status: 1, out: "" };
  throw new Error(`unexpected ${args.at(-1)}`);
};

test("given a gh that refuses escape sequences unless allowed, or one that doesn't know the flag, then runOutcome still reads the job's log", async () => {
  assert.equal(await rotationGh({ repo: "o/r", run: ghThatPrintsLogs((flag) => flag) }).runOutcome(7), "rewritten", "a gh that needs the flag");
  assert.equal(await rotationGh({ repo: "o/r", run: ghThatPrintsLogs((flag) => !flag) }).runOutcome(7), "rewritten", "a gh without the flag");
});

test("given a job's log that can't be read, then runOutcome has no outcome instead of throwing, so the summary still prints", async () => {
  assert.equal(await rotationGh({ repo: "o/r", run: ghThatPrintsLogs(() => false) }).runOutcome(7), null);
});

test("security: given terminal controls in the outcome line, then runOutcome returns only its text", async () => {
  const run = (args) => (args.at(-1).endsWith("/jobs") ? { status: 0, out: JSON.stringify({ jobs: [{ id: 70 }] }) } : { status: 0, out: "state-rotate: \u001b[2J\u001b[31mrefused\u001b[0m\u0007, nothing changed\r\n" });
  assert.equal(await rotationGh({ repo: "o/r", run }).runOutcome(7), "refused, nothing changed");
});
