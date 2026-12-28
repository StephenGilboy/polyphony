// FU-1073: for a while after a deploy, Cloudflare can still serve a Worker's
// old version. A deploy's run asks the checks that only read public pages
// again, for a bounded time; a page that stays wrong, a door that stood open
// and every failure of the nightly still fail the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { discover } from "../../../../live/lib/runner.mjs";
import { SETTLE_MS, runLive } from "../../../../live/lib/main.mjs";
import { REPEAT_EVERY_MS, settles, settlingIds } from "../../../../live/lib/settle.mjs";
import { sink } from "./fake.mjs";

const NIGHTLY = { GITHUB_WORKFLOW_REF: "o/r/.github/workflows/live-nightly.yml@refs/heads/main" };
const answers = (ok, detail) => ({ ok, detail: detail ?? (ok ? "the new page" : "the old page") });

/**
 * A run of made-up checks under real ids: { id: (seconds since the start, times asked before) => result }.
 * Each check takes a second, on a clock that only the run moves.
 */
async function release(checks, { env = "production", vars = {}, fetch = async () => new Response("ok"), deadlineMs } = {}) {
  let clock = 0;
  const asked = Object.fromEntries(Object.keys(checks).map((id) => [id, 0]));
  const discover = async () =>
    Object.entries(checks).map(([id, answer]) => ({
      id, title: "Given a deploy", boundary: "B19", environments: [env], needs: [],
      run: async (ctx) => {
        clock += 1_000;
        return answer(clock / 1000, asked[id]++, ctx);
      },
    }));
  const s = sink();
  const code = await runLive({ argv: [env, "--select", "without-need:access"], vars: { POLYPHONY_PRODUCTION_HOST: "example.test", POLYPHONY_STAGING_HOST: "staging.example.test", ...vars }, fetch, io: s.io, components: { components: [], stagingOnly: [], held: [] }, discover, deadlineMs, settle: { now: () => clock, sleep: async (t) => { clock += t; } } });
  return { code, asked, seconds: clock / 1000, text: s.out.stdout.join("\n"), summary: s.out.summary.join("\n") };
}

test("given Cloudflare serving the old version for a few seconds after a deploy, the run passes and says which checks failed at first and why", async () => {
  const newFrom = (t) => (now) => answers(now > t);
  const r = await release({ "production.draft-link": newFrom(9), "production.page-heads": newFrom(9), "production.robots": () => answers(true) });
  assert.equal(r.code, 0, r.text);
  assert.ok(r.seconds < 30, `${r.seconds} s`);
  assert.match(r.text, /^live-check: asking again production\.draft-link: the old page$/m);
  const said = /asked again for \d+ s, in case Cloudflare still served the version before the deploy: production\.draft-link, production\.page-heads failed at first and passed later/;
  assert.match(r.text, new RegExp(`^::warning title=Live checks asked again::${said.source}$`, "m"));
  assert.match(r.summary, said);
  assert.match(r.text, /^live-check: ok production\.page-heads: .* - the new page$/m);
  assert.doesNotMatch(r.text, /FAIL|::error/);
});

test("security: given a page that stays wrong after a deploy, the run fails, naming it, once the allowance is used up", async () => {
  const r = await release({ "production.page-heads": () => answers(false), "production.robots": () => answers(true) });
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /^live-check: FAIL production\.page-heads: .* - the old page$/m);
  assert.match(r.text, /^::warning .*: production\.page-heads still failed$/m);
  assert.equal(r.text.match(/asking again production\.page-heads/g).length, 1, "said once, not every 5 seconds");
  assert.ok(r.asked["production.page-heads"] > 10 && r.seconds <= SETTLE_MS / 1000 + 3, `${r.asked["production.page-heads"]} times in ${r.seconds} s`);
  assert.equal(r.asked["production.robots"], 1);
});

test("security: given a page that only the old version had right, its early pass doesn't count: the run fails", async () => {
  const r = await release({ "production.robots": (now) => answers(now <= 3), "production.draft-link": (now) => answers(now > 3) });
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /^live-check: FAIL production\.robots: /m);
});

test("security: given a check that may not be asked again, one failure is final, and nothing else is asked again", async () => {
  for (const id of ["production.mcp-challenge", "production.chat", "reachability.bypass-hosts", "routes.production-overture-outside-exact"]) {
    const r = await release({ [id]: (_, before) => answers(before > 0), "production.robots": (_, before) => answers(before > 0) });
    assert.equal(r.code, 1, id);
    assert.deepEqual(r.asked, { [id]: 1, "production.robots": 1 });
    assert.doesNotMatch(r.text, /asked again|asking again/);
  }
});

test("security: given the nightly, which follows no deploy, a check that fails once fails the run", async () => {
  const r = await release({ "overture.page-heads": (_, before) => answers(before > 0) }, { env: "staging", vars: NIGHTLY });
  assert.equal(r.code, 1);
  assert.deepEqual(r.asked, { "overture.page-heads": 1 });
  const deploy = await release({ "overture.page-heads": (_, before) => answers(before > 0) }, { env: "staging" });
  assert.equal(deploy.code, 0, deploy.text);
});

test("given every check passing, each is asked once and the run says nothing of asking again", async () => {
  const r = await release({ "production.robots": () => answers(true), "production.page-heads": () => answers(true) });
  assert.equal(r.code, 0);
  assert.deepEqual(r.asked, { "production.robots": 1, "production.page-heads": 1 });
  assert.doesNotMatch(r.text, /again/);
});

test("given a route that never answers, the wait for it (FU-989) and asking again share one allowance", async () => {
  const get = async (_now, _before, ctx) => {
    const { status } = await ctx.http.request(ctx.url("/"));
    return { ok: status === 200, detail: `/ answered ${status}` };
  };
  const r = await release({ "production.home-page": get }, { fetch: async () => new Response("error code: 522", { status: 522 }) });
  assert.equal(r.code, 1);
  assert.equal(r.asked["production.home-page"], 1);
  assert.ok(r.seconds <= SETTLE_MS / 1000 + 1, `${r.seconds} s`);
});

test("given little of the suite's time left, a failure is reported as it was seen, not as a check that didn't run", async () => {
  const r = await release({ "production.page-heads": () => answers(false) }, { deadlineMs: REPEAT_EVERY_MS });
  assert.equal(r.code, 1);
  assert.match(r.text, /FAIL production\.page-heads: .* - the old page$/m);
});

test("given this repo's checks, every one that may be asked again exists, and none signs in, posts, runs an attack or proves that a door is shut", async () => {
  const ids = (await discover()).map((s) => s.id);
  for (const id of settlingIds()) assert.ok(ids.includes(id), `${id} is no check`);
  const may = ids.filter(settles);
  assert.deepEqual(may.filter((id) => !id.startsWith("routes.")).sort(), settlingIds().sort());
  assert.deepEqual(ids.filter((id) => id.startsWith("routes.") && !settles(id)).sort(), ["routes.production-overture-outside-exact", "routes.staging-overture-outside-exact"]);
  assert.ok(!may.some((id) => /^(access|attack|mail-capture|reachability)\./.test(id)), may.join(", "));
});
