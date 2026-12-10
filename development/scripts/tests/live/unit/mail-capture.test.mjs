// INFRA-0007 (B21): the capture store's live scenarios and client, against
// OPS-0003's fake with a capture store behind staging's Access. Each
// misbehaviour makes exactly one scenario fail; the honest world passes
// them all; while the Worker is held they report "none deployed".
import { test } from "node:test";
import assert from "node:assert/strict";
import { runLive, buildContext } from "../../../../live/lib/main.mjs";
import { createOutput } from "../../../../live/lib/report.mjs";
import { LiveCheckError } from "../../../../live/lib/scenario.mjs";
import { takeSignInLinks } from "../../../../live/mail-capture/client.mjs";
import { scenarios } from "../../../../live/mail-capture/index.mjs";
import { scenarios as reachability } from "../../../../live/reachability/index.mjs";
import { fakeWorld, vars, sink, STAGING, STAGING_COMPONENTS, PRODUCTION_COMPONENTS, CI_ID, CI_SECRET } from "./fake.mjs";

const DEPLOYED = { ...STAGING_COMPONENTS, components: [...STAGING_COMPONENTS.components, "mail-capture"] };
const HELD = { ...STAGING_COMPONENTS, held: [...STAGING_COMPONENTS.held, "mail-capture"] };
const LINK = `https://${STAGING}/sign-in/complete?code=SentinelCaptureCode0001`;

async function run(world, components = DEPLOYED, over = {}) {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:mail-capture"], vars: vars(over), fetch: world.fetch, io: s.io, components });
  return { code, s, lines: s.out.stdout.filter((l) => l.startsWith("live-check: ")) };
}
const failed = (lines) => lines.filter((l) => l.startsWith("live-check: FAIL ")).map((l) => l.split(" ")[2].replace(/:$/, ""));

test("given the honest capture store behind Access, every mail-capture scenario passes", async () => {
  const { code, lines } = await run(fakeWorld());
  assert.equal(code, 0, lines.join("\n"));
  assert.equal(lines.filter((l) => l.startsWith("live-check: ok mail-capture.")).length, scenarios.length);
});

test("given the capture Worker is held, every mail-capture scenario reports none deployed and sends nothing", async () => {
  const world = fakeWorld();
  const { code, lines } = await run(world, HELD);
  assert.equal(code, 0);
  assert.equal(lines.filter((l) => / mail-capture\.[a-z-]+: .* - none deployed$/.test(l)).length, scenarios.length, lines.join("\n"));
  assert.equal(world.seen.length, 0);
});

for (const [misbehave, id] of [
  ["capture-open", "mail-capture.refuses-without-credentials"],
  ["capture-get-answers", "mail-capture.refuses-bad-requests"],
  ["capture-any-path", "mail-capture.refuses-bad-requests"],
  ["capture-any-content-type", "mail-capture.refuses-bad-requests"],
  ["capture-any-body", "mail-capture.refuses-bad-requests"],
  ["capture-cacheable", "mail-capture.ci-takes-once"],
  ["capture-forged-widens", "mail-capture.forged-assertion-widens-nothing"],
]) {
  test(`security: given a capture store that misbehaves (${misbehave}), ${id} fails`, async () => {
    const { code, lines } = await run(fakeWorld({ misbehave }));
    assert.equal(code, 1);
    assert.ok(failed(lines).includes(id), lines.join("\n"));
  });
}

test("security: given Access that admits anyone, the credential scenarios fail", async () => {
  const { lines } = await run(fakeWorld({ misbehave: "access-admits-all" }));
  assert.deepEqual(failed(lines).sort(), ["mail-capture.refuses-made-up-pair", "mail-capture.refuses-without-credentials"]);
});

test("security: CI's pair goes only to the staging host's capture path", async () => {
  const world = fakeWorld();
  await run(world);
  for (const r of world.seen.filter((x) => x.headers["cf-access-client-secret"] === CI_SECRET)) {
    assert.equal(r.host, STAGING);
    assert.match(new URL(r.url).pathname, /^\/_mail-capture/);
  }
});

test("security: given a store holding a link, the scenarios never print it", async () => {
  const { s } = await run(fakeWorld({ captured: [[LINK]], misbehave: "capture-get-answers" }));
  assert.ok(!s.all().includes("SentinelCaptureCode0001"), s.all());
  assert.ok(!s.all().includes(CI_SECRET) && !s.all().includes(CI_ID));
});

test("given production, reachability's production-routes checks the held capture Worker", async () => {
  const pr = reachability.find((x) => x.id === "reachability.production-routes");
  const targets = pr.targets({ components: { deployed: PRODUCTION_COMPONENTS.components, stagingOnly: PRODUCTION_COMPONENTS.stagingOnly, held: [...PRODUCTION_COMPONENTS.held, "mail-capture"] } });
  assert.ok(targets.includes("mail-capture"));
});

// The client FER-0003's live replay uses (FU-463, FU-530).

function clientCtx(world, sinkIo) {
  const out = createOutput({ secrets: [CI_ID, CI_SECRET], io: sinkIo });
  const ctx = buildContext({ env: "staging", vars: vars(), fetch: world.fetch, components: DEPLOYED, addSecret: out.addSecret });
  return { ctx, out };
}

test("given a Sign-in email in the store, the client returns its link and every output redacts it afterwards", async () => {
  const s = sink();
  const { ctx, out } = clientCtx(fakeWorld({ captured: [[LINK]] }), s.io);
  const links = await takeSignInLinks(ctx, { since: Date.now() - 1000, sleep: async () => {} });
  assert.deepEqual(links, [LINK]);
  out.line(`stdout ${LINK}`);
  out.error(`stderr ${LINK}`);
  out.summary(`summary ${LINK}`);
  out.results("staging", "x", [{ id: "x.y", title: "t", ok: false, detail: `detail ${LINK}` }]);
  assert.ok(!s.all().includes("SentinelCaptureCode0001"), s.all());
  assert.ok(s.out.stdout.some((l) => l.startsWith("::error ") && l.includes("[redacted]")));
});

test("given an empty store, the client polls until the deadline and then fails with fixed words", async () => {
  let t = 0;
  const { ctx } = clientCtx(fakeWorld(), sink().io);
  await assert.rejects(
    takeSignInLinks(ctx, { since: Date.now(), deadlineMs: 5000, pollMs: 1000, now: () => t, sleep: async (ms) => void (t += ms) }),
    (e) => e instanceof LiveCheckError && /no Sign-in mail arrived/.test(e.message),
  );
});

test("given a store that refuses, the client fails naming the status only", async () => {
  const { ctx } = clientCtx(fakeWorld({ misbehave: "access-refuses-ci" }), sink().io);
  await assert.rejects(takeSignInLinks(ctx, { since: Date.now(), sleep: async () => {} }), (e) => e instanceof LiveCheckError && /^the capture store answered \d+$/.test(e.message));
});
