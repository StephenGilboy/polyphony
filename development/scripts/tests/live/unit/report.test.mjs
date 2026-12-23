// OPS-0003: the report. One line per scenario, an ::error annotation and a
// step-summary row per failure, and a redaction pass on every output (stdout,
// annotations, the summary and the top-level error handler). Security
// scenarios (D-35): the attacker is a deployed system that puts secrets,
// emails and JWTs into its answers, or an error message that carries the
// workers.dev URL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOutput, redactor } from "../../../../live/lib/report.mjs";
import { SETTLE_MS, runLive } from "../../../../live/lib/main.mjs";
import { fakeWorld, vars, sink, WORKERS_DEV, STAGING_COMPONENTS, PRODUCTION_COMPONENTS, CI_ID, CI_SECRET, SUBDOMAIN, TOTP } from "./fake.mjs";

const SENTINELS = [CI_ID, CI_SECRET, SUBDOMAIN, TOTP, "owner@example.test", "eyJhbGciOiJFUzI1NiJ9", "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", "cfast_"];
const clean = (text) => {
  for (const x of SENTINELS) assert.ok(!text.includes(x), `the output carries ${x.slice(0, 6)}...:\n${text}`);
};

test("security: given secret values, an email, a JWT, an Access hex secret or a cfast_ secret, the redactor removes each", () => {
  const r = redactor([CI_ID, CI_SECRET, SUBDOMAIN, TOTP]);
  const text = r(`a ${CI_ID} b ${CI_SECRET} c https://x.${SUBDOMAIN}.workers.dev/ d ${TOTP} e someone@example.org f eyJa.eyJb.sig g ${"ab12".repeat(16)} h cfast_Zz09-_x i`);
  clean(text);
  assert.ok(!text.includes("someone@example.org") && !text.includes("eyJa.eyJb") && !text.includes("ab12ab12") && !text.includes("cfast_Zz"));
  assert.match(text, /^a \S+ b \S+ c /);
});

test("given a short or empty secret value, the redactor ignores it rather than blanking the output", () => {
  const r = redactor(["", undefined, "ab"]);
  assert.equal(r("staging: passed"), "staging: passed");
});

test("given results, the output prints a line each, an ::error annotation per failure, and appends a summary table naming each scenario", () => {
  const s = sink();
  const out = createOutput({ secrets: [], io: s.io });
  out.results("staging", "component:x", [
    { id: "x.good", title: "Given a, then b", ok: true, detail: "fine" },
    { id: "x.bad", title: "Given c, then d", ok: false, detail: "answered 200 | sorry" },
  ]);
  const text = s.out.stdout.join("\n");
  assert.match(text, /^live-check: ok x\.good: Given a, then b - fine$/m);
  assert.match(text, /^live-check: FAIL x\.bad: Given c, then d - answered 200 \| sorry$/m);
  assert.match(text, /^::error title=x\.bad::Given c, then d - answered 200 \| sorry$/m);
  assert.doesNotMatch(text, /::error title=x\.good/);
  const md = s.out.summary.join("");
  assert.match(md, /Live checks: staging/);
  assert.match(md, /\| FAIL \| `x\.bad` \|/);
  assert.match(md, /\| ok \| `x\.good` \|/);
  assert.match(md, /answered 200 \\\| sorry/);
});

test("security: given an annotation whose text carries a newline or a percent sign, it stays one workflow command", () => {
  const s = sink();
  const out = createOutput({ secrets: [], io: s.io });
  out.results("staging", "component:x", [{ id: "x.bad", title: "t", ok: false, detail: "a\n::warning::b 100%" }]);
  const ann = s.out.stdout.filter((l) => l.startsWith("::"));
  assert.equal(ann.length, 1);
  assert.match(ann[0], /a%0A::warning::b 100%25/);
});

test("security: given a deployed system whose answers carry the secrets, an email and a JWT, nothing the suite writes carries them", async () => {
  for (const [env, sel] of [["staging", "without-need:workers-dev"], ["staging", "component:reachability"]]) {
    const s = sink();
    await runLive({ argv: [env, "--select", sel], vars: vars(WORKERS_DEV), fetch: fakeWorld({ misbehave: "leaky-401" }).fetch, io: s.io, components: STAGING_COMPONENTS });
    clean(s.all());
  }
});

test("security: given a fetch whose error message carries the workers.dev URL and the subdomain, neither the scenario's line nor the summary carries them", async () => {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:reachability"], vars: vars(WORKERS_DEV), fetch: fakeWorld({ misbehave: "workers-dev-leaky-error" }).fetch, io: s.io, components: STAGING_COMPONENTS });
  assert.equal(code, 0, s.all());
  clean(s.all());
});

test("security: given an error that escapes to the top-level handler carrying the workers.dev URL, the handler's line is redacted", async () => {
  const s = sink();
  const discover = async () => {
    throw new Error(`boom at https://polyphony-cadence-production.${SUBDOMAIN}.workers.dev/ with ${CI_SECRET}`);
  };
  const code = await runLive({ argv: ["production", "--select", "without-need:access"], vars: vars(WORKERS_DEV), fetch: fakeWorld().fetch, io: s.io, components: PRODUCTION_COMPONENTS, discover });
  assert.equal(code, 1);
  assert.match(s.all(), /live-check: FAIL/);
  clean(s.all());
});

test("security: the summary goes through the redactor too", () => {
  const s = sink();
  const out = createOutput({ secrets: [SUBDOMAIN], io: s.io });
  out.results("staging", "component:x", [{ id: "x.bad", title: `t ${SUBDOMAIN}`, ok: false, detail: `d owner@example.test` }]);
  clean(s.all());
});

// INFRA-0007: a secret learned after the output exists (a captured Sign-in link).

test("given a pass whose detail says WARNING:, the output adds a ::warning annotation for it, and none for a plain pass (FU-846)", () => {
  const s = sink();
  const out = createOutput({ secrets: [], io: s.io });
  out.results("staging", "component:x", [
    { id: "x.capped", title: "Given e, then f", ok: true, detail: "m1: done; WARNING: m2 capped" },
    { id: "x.good", title: "Given a, then b", ok: true, detail: "fine" },
  ]);
  const text = s.out.stdout.join("\n");
  assert.match(text, /^::warning title=x\.capped::m1: done; WARNING: m2 capped$/m);
  assert.doesNotMatch(text, /::(warning|error) title=x\.good/);
  assert.match(text, /^live-check: staging: passed \(2 scenarios\)$/m);
});

test("security: a value added with addSecret after createOutput is redacted on stdout, stderr, ::error lines and the step summary", () => {
  const got = { stdout: [], stderr: [], summary: [] };
  const out = createOutput({ secrets: [], io: { stdout: (x) => got.stdout.push(x), stderr: (x) => got.stderr.push(x), appendSummary: (x) => got.summary.push(x) } });
  const link = "https://staging.example.test/sign-in?code=LateSentinel42";
  out.addSecret(link);
  out.line(`a ${link}`);
  out.error(`b ${link}`);
  out.summary(`c ${link}`);
  out.results("staging", "x", [{ id: "x.y", title: "t", ok: false, detail: link }]);
  for (const where of ["stdout", "stderr", "summary"]) {
    assert.ok(got[where].length > 0);
    for (const l of got[where]) assert.ok(!l.includes("LateSentinel42"), `${where}: ${l}`);
  }
  assert.ok(got.stdout.some((l) => l.startsWith("::error ")));
});

test("security: a secret that contains | is redacted in the step summary's table, not split by the cell escaping", () => {
  const got = { stdout: [], stderr: [], summary: [] };
  const out = createOutput({ secrets: [], io: { stdout: (x) => got.stdout.push(x), stderr: (x) => got.stderr.push(x), appendSummary: (x) => got.summary.push(x) } });
  const link = "https://staging.example.test/sign-in?code=Pipe|Sentinel0042";
  out.addSecret(link);
  out.results("staging", "x", [{ id: "x.y", title: `t ${link}`, ok: false, detail: `d ${link}` }]);
  const summary = got.summary.join("\n");
  assert.ok(summary.includes("[redacted]"), summary);
  assert.ok(!summary.includes("Sentinel0042"), summary);
});

test("security: addSecret refuses a value too short to redact safely, rather than keeping it", () => {
  const out = createOutput({ secrets: [], io: { stdout() {}, stderr() {} } });
  assert.throws(() => out.addSecret("abc"));
  assert.throws(() => out.addSecret(undefined));
});

test("given a deploy's run whose routes are still spreading, the run passes and says it waited; given a real 522, it fails and says so too (FU-989)", async () => {
  const world = (bad) => {
    let left = bad;
    return async () => (left-- > 0 ? new Response("error code: 522", { status: 522 }) : new Response("ok", { status: 200 }));
  };
  const discover = async () => [{ id: "demo.page", title: "Given a page", boundary: "B19", environments: ["production"], needs: [], run: async (ctx) => { const r = await ctx.http.request(ctx.url("/")); return { ok: r.status === 200, detail: `/ answered ${r.status}` }; } }];
  for (const [bad, code] of [[0, 0], [2, 0], [Infinity, 1]]) {
    let clock = 0;
    const s = sink();
    const got = await runLive({ argv: ["production", "--select", "component:demo"], vars: { POLYPHONY_PRODUCTION_HOST: "example.test" }, fetch: world(bad), io: s.io, components: { components: [], stagingOnly: [], held: [] }, discover, settle: { now: () => clock, sleep: async (t) => { clock += t; } } });
    const text = s.out.stdout.join("\n");
    assert.equal(got, code, text);
    assert.equal(/live-check: waited \d+ s in all for a Worker to answer 1 request/.test(text), bad > 0, text);
    assert.equal(/^::warning title=Live checks waited::waited \d+ s/m.test(text), bad > 0, text);
    assert.equal(/^waited \d+ s in all/m.test(s.out.summary.join("\n")), bad > 0);
    assert.ok(clock <= SETTLE_MS);
  }
});
