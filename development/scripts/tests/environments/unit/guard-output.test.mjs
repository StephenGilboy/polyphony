// PLAT-0025 PR 1 (D-428): what the wrangler guard prints, and what it hands
// to Wrangler. The first group runs the real guard and the pinned Wrangler
// against a stand-in API that repeats the request it was sent; the second
// runs the guard with a pnpm that records each call. Every value is made up.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { standInApi } from "../stand-in/api.mjs";
import { GUARD, REPO, WORKERS, DEPLOY_ENV, fakePnpm, jobEnv, marks, pinnedWrangler, privateSettings, runTo, scratchTree, shown, unmarked } from "../stand-in/tree.mjs";
import { CAUSES_BY_CODE, CAUSES_BY_LINE, PRIVATE_CONFIG, bindingLines, causeOf, failureLines, successLines } from "../../../environments/lib/guard.mjs";
import { PUBLIC_PLACEHOLDERS, UNFILLED_LIMIT, VAR_PLACEHOLDERS, standInConfig } from "../../../environments/lib/rules.mjs";

const A = privateSettings("a");
const B = privateSettings("b");
const DEPLOY = ["deploy", "--env", "staging", "--tag", "abc123"];
const trees = [];
/** Each run gets its own tree: the guard writes one config a Worker. */
function tree() {
  const t = scratchTree();
  trees.push(t);
  return t;
}
after(() => trees.forEach((t) => t.remove()));

const guard = (t, component, args, env, input) => runTo(process.execPath, ["--", GUARD, t.dir(component), ...args], { env, cwd: REPO, input });

/** The real guard and pinned Wrangler, on a stand-in API: { status, out, api }. */
async function real(component, args, settings, { api: options, input, extra, source } = {}) {
  const t = tree();
  if (source !== undefined) t.source(component, source);
  const api = await standInApi(options);
  try {
    return { ...(await guard(t, component, args, jobEnv(settings, api, { PATH: pinnedWrangler(t.root), ...extra }), input)), requests: api.requests };
  } finally {
    await api.close();
  }
}

/** Runs the jobs a few at a time, in order. */
async function several(jobs, atOnce = 4) {
  const out = [];
  for (let i = 0; i < jobs.length; i += atOnce) out.push(...(await Promise.all(jobs.slice(i, i + atOnce).map((j) => j()))));
  return out;
}

const uploads = (r) => r.method === "PUT" && /\/workers\/scripts\/[^/]+$/.test(r.path);
const refuseUpload = (code, message) => ({ refuse: (r) => (uploads(r) ? { errors: [{ code, message: message(r) }] } : undefined) });
const lines = (list) => list.map((l) => `wrangler guard: ${l}\n`).join("");
const failed = (worker, sentence) =>
  lines([
    `${worker}: wrangler deploy failed (exit status 1). Wrangler's own text is held back, because it can repeat a private value (D-428)`,
    "Part of it may be live already: a deploy uploads the Worker, releases it, then sets its routes and schedules",
    "The Worker bundles, so its build isn't the cause",
    `Cause: ${sentence}`,
  ]);
const UNLISTED = `the cause isn't on the guard's list: see "When an upload fails" in development/runbooks/deploy.md`;

// The pinned Wrangler, for real.

test("security: given an upload that succeeds, the output names the Worker, its environment and its bindings, and is the same whatever the private settings are", async () => {
  const components = Object.keys(WORKERS);
  const runs = await several(components.flatMap((c) => [A, B].map((s) => () => real(c, DEPLOY, s))));
  components.forEach((c, i) => {
    const [a, b] = [runs[2 * i], runs[2 * i + 1]];
    assert.equal(a.status, 0, a.out);
    assert.ok(a.requests.some(uploads), `${c} was uploaded`);
    assert.ok(shown(a.requests.find(uploads).body, A).length > 0, `${c}'s upload holds the settings`);
    assert.equal(a.out, b.out, c);
    assert.deepEqual(shown(a.out, A), [], c);
    assert.match(a.out, new RegExp(`^wrangler guard: polyphony-${c}-staging: wrangler deploy succeeded, with these bindings:\n(wrangler guard:   [A-Za-z0-9 ]+ [A-Z0-9_]+\n)+$`));
  });
  const cadence = runs[2 * components.indexOf("cadence")].out;
  for (const l of ["var CADENCE_HEALTH_POLICY", "rate limit GRANT_LIMIT", "service FERMATA", "Durable Object REGISTRY"]) assert.ok(cadence.includes(`  ${l}\n`), l);
});

test("security: given an upload Cloudflare refuses while repeating a private setting in any spelling, nothing of its text is printed and the output is the same each time", async () => {
  const limit = (s) => JSON.parse(s.POLYPHONY_CADENCE_GRANT_LIMIT).limit;
  const policy = (s) => s.POLYPHONY_CADENCE_HEALTH_POLICY;
  const spellings = {
    "the whole request": () => (r) => r.body,
    "beside a unit": (s) => () => `limit ${limit(s)}s and 10s`,
    grouped: (s) => () => `limit ${limit(s).toLocaleString("en-US")}`,
    "after a colour code": (s) => () => `\u001b[31m${limit(s)}\u001b[0m`,
    "escaped quotes": (s) => () => JSON.stringify(policy(s)),
    "cut short": (s) => () => `${policy(s).slice(0, 40)}...`,
    "over two lines": (s) => () => `${policy(s).slice(0, 40)}\n${policy(s).slice(40)}`,
    "one digit beside a position and a count": (s) => () => `index.ts:${JSON.parse(policy(s)).open_after_failures}:57, 3 commands executed successfully`,
    "inside a code": (s) => () => `[code: ${limit(s)}]\nand more`,
  };
  const runs = await several(Object.values(spellings).flatMap((spell) => [A, B].map((s) => () => real("cadence", DEPLOY, s, { api: refuseUpload(10999, spell(s)) }))));
  Object.keys(spellings).forEach((name, i) => {
    for (const r of runs.slice(2 * i, 2 * i + 2)) {
      assert.equal(r.status, 1, name);
      assert.ok(r.requests.some(uploads), `${name}: the upload was reached`);
      assert.equal(r.out, failed("polyphony-cadence-staging", UNLISTED), name);
    }
  });
});

test("given the same refusal without the guard, Wrangler's own output does show the settings, so the tests above can fail", async () => {
  const t = tree();
  const fake = fakePnpm(t.root);
  assert.equal((await guard(t, "cadence", DEPLOY, jobEnv(A, undefined, { PATH: fake.path }))).status, 0);
  const [call] = fake.calls();
  writeFileSync(call.argv[call.argv.indexOf("--config") + 1], call.config);
  const api = await standInApi(refuseUpload(10999, (r) => r.body));
  const r = await runTo("pnpm", call.argv, { cwd: join(t.root, "edge"), env: jobEnv(A, api, { PATH: pinnedWrangler(t.root), WRANGLER_LOG: "error", WRANGLER_WRITE_LOGS: "false" }) });
  await api.close();
  assert.ok(shown(r.out, A).length >= 3, "the limit and the policy");
});

test("given an upload that fails for a listed cause, the guard's own sentence shows with its number, and with no answer it says to run the job again", async () => {
  const worker = "polyphony-cadence-staging";
  const startup = `${CAUSES_BY_CODE[10021]} (Cloudflare's code 10021)`;
  const token = `${CAUSES_BY_CODE[10000]} (Cloudflare's code 10000)`;
  const [validation, repeated, refusedToken, silent, strict] = await several([
    () => real("cadence", DEPLOY, A, { api: refuseUpload(10021, (r) => r.body) }),
    // Wrangler adds the real code after the message, so an earlier one is repeated text.
    () => real("cadence", DEPLOY, A, { api: refuseUpload(10021, () => "a repeated line [code: 10027]\nand the rest") }),
    () => real("cadence", DEPLOY, A, { api: { refuse: () => ({ status: 403, errors: [{ code: 10000, message: "Authentication error" }] }) } }),
    () => real("cadence", DEPLOY, A, { api: { drop: true } }),
    () => real("cadence", DEPLOY, A, { api: { exists: true } }),
  ]);
  assert.equal(validation.out, failed(worker, startup));
  assert.equal(repeated.out, failed(worker, startup));
  assert.equal(refusedToken.out, failed(worker, token));
  assert.equal(silent.out, failed(worker, "Cloudflare gave no answer. Run the job again"));
  assert.match(strict.out, /Cause: the Worker was last changed outside the deploy, in Cloudflare's dashboard/);
  assert.ok(!strict.requests.some(uploads), "--strict stopped before the upload");
  for (const r of [validation, repeated, refusedToken, silent, strict]) assert.equal(r.status, 1);
});

test("given a Worker that doesn't build, the build error shows in full with none of the settings", async () => {
  const [r] = await several([() => real("cadence", DEPLOY, A, { source: 'import x from "./not-there.js";\nexport default x;\nexport class MotifRegistry {}\n' })]);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /Could not resolve "\.\/not-there\.js"/);
  assert.match(r.out, /src\/index\.js:1:14/);
  assert.match(r.out, /wrangler guard: Cause: the Worker's dry run fails too, with the error shown above\n/);
  assert.ok(!r.out.includes("The Worker bundles"));
  assert.deepEqual(shown(r.out, A), []);
});

test("security: given a command that stores a Worker's secrets, whether it succeeds or fails, nothing Wrangler wrote is printed", async () => {
  const secret = "made-up-secret-words";
  const repeat = { refuse: (r) => (r.method !== "GET" ? { errors: [{ code: 10999, message: r.body }] } : undefined) };
  const file = join(tree().root, "secrets.json");
  writeFileSync(file, JSON.stringify({ SIGNING_KEY: secret }));
  const calls = { "wrangler secret bulk": [["secret", "bulk", file, "--env", "staging"], undefined], "wrangler secret put": [["secret", "put", "SIGNING_KEY", "--env", "staging"], secret] };
  for (const [command, [args, input]] of Object.entries(calls)) {
    const [stored, refused] = await several([() => real("cadence", args, A, { input, api: { exists: true } }), () => real("cadence", args, A, { input, api: { exists: true, ...repeat } })]);
    assert.ok(refused.requests.some((r) => r.body.includes(secret)), `${command} sent the secret`);
    assert.equal(stored.out, lines([`polyphony-cadence-staging: ${command}: its secrets were stored`]));
    assert.equal(stored.status, 0);
    assert.equal(refused.out, lines([`polyphony-cadence-staging: ${command} failed (exit status 1). Wrangler's own text is held back, because it can repeat a private value (D-428)`, `Cause: ${UNLISTED}`, "Some of the secrets may be stored already"]));
    assert.equal(refused.status, 1);
  }
});

// The guard's calls, recorded.

test("given random keys that hold a marked number by chance, the fixture makes them again, so a mark found below is always a private setting", () => {
  const made = [{ KEY: "ab7351cd" }, { KEY: "ab8467cd" }, { KEY: "ab73510cd" }];
  assert.deepEqual(unmarked(() => made.shift()), { KEY: "ab73510cd" });
  assert.equal(made.length, 0);
  for (const s of [A, B]) assert.deepEqual(shown(JSON.stringify(DEPLOY_ENV), s), []);
});

const OTHERS = [
  ["secret", "put", "KEY", "--env", "staging"],
  ["secret", "bulk", "secrets.json", "--env", "staging"],
  ["secret", "delete", "KEY", "--env", "staging"],
  ["secret", "list", "--format", "json", "--env", "staging"],
  ["d1", "migrations", "apply", "DB", "--remote", "--env", "staging"],
  ["d1", "execute", "DB", "--remote", "--json", "--command", "SELECT 1", "--env", "staging"],
  ["versions", "deploy", "abc@100%", "--yes", "--env", "staging"],
  ["rollback", "abc", "--yes", "--env", "staging"],
  ["tail", "--env", "staging"],
  ["deploy", "--dry-run", "--env", "staging"],
  ["versions", "upload", "--dry-run", "--env", "staging"],
];

test("security: given any command that isn't an upload, neither its config nor its environment holds a private setting", async () => {
  const seen = new Set();
  await several(Object.keys(WORKERS).map((c) => async () => {
    const t = tree();
    const fake = fakePnpm(t.root);
    const env = jobEnv(A, undefined, { PATH: fake.path });
    for (const args of [...OTHERS, DEPLOY, ["versions", "upload", "--env", "staging"]]) {
      fake.clear();
      const r = await guard(t, c, args, env);
      assert.equal(r.status, 0, r.out);
      const [call, ...more] = fake.calls();
      assert.equal(more.length, 0);
      for (const name of PRIVATE_CONFIG) assert.ok(!(name in call.env), `${name} reached ${args.join(" ")}`);
      assert.deepEqual(shown(JSON.stringify(call.env), A), []);
      if (OTHERS.includes(args)) {
        assert.deepEqual(shown(call.config, A), [], `${c}: ${args.join(" ")}`);
        for (const b of JSON.parse(call.config).env.staging.ratelimits ?? []) assert.deepEqual(b.simple, UNFILLED_LIMIT);
      } else for (const m of shown(call.config, A)) seen.add(m);
    }
  }));
  // Each of the seven does reach an upload's config, so its absence above means something.
  for (const name of PRIVATE_CONFIG) assert.ok(marks({ ...A }).some((m) => A[name].includes(m) && seen.has(m)), name);
});

test("given a setting the deploy would refuse, a command that isn't an upload still refuses it, by member name", async () => {
  const t = tree();
  const fake = fakePnpm(t.root);
  const r = await guard(t, "cadence", ["secret", "list", "--env", "staging"], jobEnv({ ...A, POLYPHONY_CADENCE_GRANT_LIMIT: '{"limit":-7351,"period":10}' }, undefined, { PATH: fake.path }));
  assert.equal(r.status, 1);
  assert.match(r.out, /POLYPHONY_CADENCE_GRANT_LIMIT/);
  assert.ok(!r.out.includes("7351"));
  assert.equal(fake.calls().length, 0);
});

test("given a job whose environment turns Wrangler's log up, an upload and a dry run still run at error, with no log file", async () => {
  const t = tree();
  const fake = fakePnpm(t.root);
  for (const args of [DEPLOY, ["deploy", "--dry-run", "--env", "staging"]]) await guard(t, "cadence", args, jobEnv(A, undefined, { PATH: fake.path, WRANGLER_LOG: "debug", WRANGLER_WRITE_LOGS: "true" }));
  assert.deepEqual(fake.calls().map((c) => [c.env.WRANGLER_LOG, c.env.WRANGLER_WRITE_LOGS]), [["error", "false"], ["error", "false"]]);
});

test("given an upload that writes more than a megabyte, the call isn't ended, and its exit status is the guard's", async () => {
  const t = tree();
  const noisy = (status) => fakePnpm(t.root, `if (!argv.includes("--dry-run")) { fs.writeSync(1, "x".repeat(65536)); for (let i = 0; i < 40; i++) fs.writeSync(2, "y".repeat(65536)); process.exit(${status}); }`);
  const passed = await guard(t, "cadence", DEPLOY, jobEnv(A, undefined, { PATH: noisy(0).path }));
  assert.equal(passed.status, 0);
  assert.match(passed.out, /succeeded/);
  const fake = noisy(7);
  const r = await guard(t, "cadence", DEPLOY, jobEnv(A, undefined, { PATH: fake.path }));
  assert.equal(r.status, 7);
  assert.match(r.out, /failed \(exit status 7\)/);
  assert.ok(!/[xy]{50}/.test(r.out));
  assert.deepEqual(fake.calls().map((c) => c.argv.includes("--dry-run")), [false, true]);
});

test("security: given an upload that fails, either kind, its text is held back and the dry run that follows is given stand-ins only", async () => {
  for (const args of [DEPLOY, ["versions", "upload", "--env", "staging"]]) {
    const t = tree();
    const repeat = 'if (!argv.includes("--dry-run")) { const c = fs.readFileSync(argv[argv.indexOf("--config") + 1], "utf8"); fs.writeSync(1, c); fs.writeSync(2, c); process.exit(FAILS); }';
    const passing = fakePnpm(t.root, repeat.replace("FAILS", "0"));
    const passed = await guard(t, "cadence", args, jobEnv(A, undefined, { PATH: passing.path }));
    assert.equal(passed.status, 0);
    assert.deepEqual(shown(passed.out, A), [], args.join(" "));
    assert.doesNotMatch(passed.out, /^(?!wrangler guard: ).+/m);
    passing.clear();
    const failing = fakePnpm(t.root, repeat.replace("FAILS", "1"));
    const r = await guard(t, "cadence", args, jobEnv(A, undefined, { PATH: failing.path }));
    assert.equal(r.status, 1);
    assert.deepEqual(shown(r.out, A), [], args.join(" "));
    assert.doesNotMatch(r.out, /^(?!wrangler guard: ).+/m);
    const [upload, dry, ...more] = failing.calls();
    assert.equal(more.length, 0);
    assert.ok(shown(upload.config, A).length > 0, "the upload had the settings to repeat");
    assert.ok(dry.argv.includes("--dry-run"));
    assert.deepEqual(shown(dry.config, A), [], `the dry run after ${args.join(" ")}`);
    assert.deepEqual(shown(JSON.stringify(dry.env), A), []);
  }
});

// The guard's own words.

test("given Wrangler's text, only the last code that ends a line counts, colour codes and all", () => {
  assert.equal(causeOf("one [code: 10027]\ntwo [code: 10021]\n"), `${CAUSES_BY_CODE[10021]} (Cloudflare's code 10021)`);
  assert.equal(causeOf("real \u001b[1m[code: 10027]\u001b[0m\nTo learn more, visit x"), `${CAUSES_BY_CODE[10027]} (Cloudflare's code 10027)`);
  assert.equal(causeOf("listed [code: 10027]\nreal [code: 77777]"), UNLISTED);
  assert.equal(causeOf("[code: 10027] in the middle"), UNLISTED);
  assert.equal(causeOf("[code: constructor]"), UNLISTED);
  assert.equal(causeOf("it says fetch failed somewhere"), UNLISTED);
  assert.equal(causeOf(""), UNLISTED);
  for (const [line, cause] of Object.entries(CAUSES_BY_LINE)) assert.equal(causeOf(`\n\u001b[31m✘ \u001b[41;97mERROR\u001b[0m\n✘ [ERROR] ${line}\n`), cause);
});

test("given any failure, no sentence says or suggests that nothing was changed, and a deploy's says part may be live", () => {
  const texts = [...Object.keys(CAUSES_BY_CODE).map((c) => `[code: ${c}]`), ...Object.keys(CAUSES_BY_LINE).map((l) => `✘ [ERROR] ${l}`), ""];
  for (const text of texts)
    for (const command of ["wrangler deploy", "wrangler versions upload", "wrangler secret bulk", "wrangler secret put"])
      for (const bundles of [true, false]) {
        const out = failureLines({ holds: command.includes("secret") ? "secrets" : "upload", command, worker: "w", status: 1, text, bundles }).join("\n");
        assert.doesNotMatch(out, /nothing (was|is|has|changed)|no change|not (been )?(deployed|released|stored|live)|unchanged|still (running|serving)|safe to/i, out);
        if (command === "wrangler deploy") assert.match(out, /may be live already/);
        if (command.includes("secret")) assert.doesNotMatch(out, /bundle|dry run/);
      }
  assert.match(failureLines({ holds: "upload", command: "wrangler deploy", worker: "w", status: null, text: "", bundles: true })[0], /stopped by a signal/);
});

test("given a Worker's config, its bindings are named by kind and name and nothing else", () => {
  const env = { vars: { V: "v-value" }, kv_namespaces: [{ binding: "K", id: "k-id" }], d1_databases: [{ binding: "D", database_id: "d-id" }], r2_buckets: [{ binding: "R", bucket_name: "r-name" }], services: [{ binding: "S", service: "s-name" }], durable_objects: { bindings: [{ name: "O", class_name: "C" }] }, queues: { producers: [{ binding: "Q", queue: "q-name" }] }, ratelimits: [{ name: "L", simple: { limit: 7, period: 10 } }], send_email: [{ name: "E", allowed_sender_addresses: ["a@b.test"] }], assets: { binding: "A", directory: "./d" }, ai: { binding: "I" } };
  const want = ["var V", "KV namespace K", "D1 database D", "R2 bucket R", "service S", "Durable Object O", "queue Q", "rate limit L", "email sender E", "assets A", "AI I"];
  assert.deepEqual(bindingLines({ env: { staging: env } }, "staging"), want);
  assert.deepEqual(bindingLines({ env: { staging: {} } }, "staging"), []);
  assert.deepEqual(successLines({ holds: "upload", command: "wrangler deploy", worker: "w", bindings: ["var V"] }), ["w: wrangler deploy succeeded, with these bindings:", "  var V"]);
});

test("security: given a placeholder nobody has listed as public, its value is private: the stand-in config keeps the placeholder", () => {
  const checked = { env: { staging: { vars: { NEW: "{{brand-new}}", NAME: "{{site-name}}", PLAIN: "x" }, ratelimits: [{ name: "L", namespace_id: "1", simple: UNFILLED_LIMIT }] } } };
  const filled = { name: "w", env: { staging: { vars: { NEW: "7349", NAME: "Fixture Site", PLAIN: "x" }, ratelimits: [{ name: "L", namespace_id: "1", simple: { limit: 7351, period: 10 } }] } } };
  assert.deepEqual(standInConfig("staging", checked, filled), { name: "w", env: { staging: { vars: { NEW: "{{brand-new}}", NAME: "Fixture Site", PLAIN: "x" }, ratelimits: [{ name: "L", namespace_id: "1", simple: { limit: 1, period: 60 } }] } } });
  assert.equal(filled.env.staging.vars.NEW, "7349", "the filled config is untouched");
  for (const p of PUBLIC_PLACEHOLDERS) assert.ok(p in VAR_PLACEHOLDERS, `${p} is a placeholder the deploy fills`);
  assert.equal(PRIVATE_CONFIG.length, 7);
});
