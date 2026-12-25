// CAD-0008 PR 2: the nightly's check of cadence.motifs (cadence.motif-status,
// FU-816), with the run's one sign-in. It passes against the honest fake world
// and fails, naming itself, against a world wrong in exactly one way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runLive } from "../../../../live/lib/main.mjs";
import { fakeWorld, vars, sink, WORKERS_DEV, STAGING_COMPONENTS } from "./fake.mjs";

const ID = "cadence.motif-status";
const DEPLOYED = { ...STAGING_COMPONENTS, components: [...STAGING_COMPONENTS.components, "mail-capture"] };

async function run(world, over = { POLYPHONY_LIVE_SIGN_IN_MAIL: "1" }) {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:cadence"], vars: vars({ ...WORKERS_DEV, ...over }), fetch: world.fetch, io: s.io, components: DEPLOYED });
  const text = s.out.stdout.join("\n");
  return { code, text, line: text.split("\n").find((l) => l.startsWith("live-check: ") && l.includes(` ${ID}: `)) ?? "" };
}

test("given the honest world, a Visitor's cadence.motifs shows Echo Online", async () => {
  const r = await run(fakeWorld());
  assert.equal(r.code, 0, r.text);
  assert.match(r.line, /^live-check: ok .*Echo is Online/);
});

for (const [misbehave, says] of [
  ["status-refused", /without a list of Motifs/],
  ["status-echo-missing", /Echo is missing/],
  ["status-echo-offline", /Echo is Offline/],
  ["status-other-motif", /every Motif listed is deployed/],
  ["status-detail-shown", /id, state and last change only/],
]) {
  test(`given a world where ${misbehave}, the status check fails and says so`, async () => {
    const r = await run(fakeWorld({ misbehave }));
    assert.equal(r.code, 1, r.text);
    assert.match(r.line, /^live-check: FAIL /);
    assert.match(r.line, says);
  });
}

test("budget: on a deploy's run, which may not send a Sign-in mail, the check has nothing to target", async () => {
  const r = await run(fakeWorld(), {});
  assert.equal(r.code, 0, r.text);
  assert.match(r.line, / - none deployed$/);
});
