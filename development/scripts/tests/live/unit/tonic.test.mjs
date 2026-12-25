// TON-0005 PR 3: the live Tonic suite (development/live/tonic). After every
// staging deploy, tonic.scope-advertised checks without a token that
// Cadence's and Fermata's metadata list tonic:read. On a run that may send a
// Sign-in mail, the token checks share the run's one sign-in: the Tool list,
// tonic.profile's version (or "no staging Profile published" until TON-0007)
// the unknown-Tool error, and (TON-0007) the same error for an Owner Tool. Each passes against the honest fake world and
// fails, naming itself, against a world wrong in exactly one way; answer
// text never reaches the report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runLive } from "../../../../live/lib/main.mjs";
import { FUGUE_PUBLIC_TOOLS, OWNER_TOOL, PUBLIC_TOOLS, REPERTOIRE_PUBLIC_TOOLS, TONIC_TOOLS } from "../../../../live/tonic/index.mjs";
import { PUBLIC_SCOPES } from "../../../../live/fermata/scenarios.mjs";
import { OWNER_TOOLS, TONIC_TOOLS as MANIFEST_TONIC_TOOLS } from "../../../../../edge/packages/tonic/src/domain/tools.ts";
import { ownManifest } from "../../../../../edge/workers/cadence/src/domain/own_tools/manifest.ts";
import { echoManifest } from "../../../../../edge/workers/motif-echo/src/domain/manifest.ts";
import { repertoireManifest } from "../../../../../edge/workers/motif-repertoire/src/domain/manifest.ts";
import { fakeWorld, vars, sink, WORKERS_DEV, STAGING_COMPONENTS, TONIC_ANSWER_MARK, fugueTools } from "./fake.mjs";

const DEPLOYED = { ...STAGING_COMPONENTS, components: [...STAGING_COMPONENTS.components, "mail-capture"] };
const MAIL = { POLYPHONY_LIVE_SIGN_IN_MAIL: "1" };
const IDS = ["tonic.scope-advertised", "tonic.tools-listed", "tonic.profile-version", "tonic.unknown-tool", "tonic.owner-tools-hidden"];
const VERSION = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

async function run(world, { over = MAIL, components = DEPLOYED, select = "component:tonic" } = {}) {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", select], vars: vars({ ...WORKERS_DEV, ...over }), fetch: world.fetch, io: s.io, components });
  return { code, text: s.out.stdout.join("\n"), all: s.all() };
}
const line = (text, id) => text.split("\n").find((l) => l.startsWith(`live-check: ok ${id}:`) || l.startsWith(`live-check: FAIL ${id}:`)) ?? "";
const ok = (text, id) => line(text, id).startsWith(`live-check: ok ${id}:`);

test("given the Tool lists, Tonic's are its manifest's and the Public set is Cadence's own, Echo's, Tonic's, Fugue's and Repertoire's Public Tools (FUG-0011, REP-0007)", () => {
  assert.deepEqual([...TONIC_TOOLS].sort(), [...MANIFEST_TONIC_TOOLS].sort());
  const echo = echoManifest("0.0.0").tools.map((t) => t.name);
  const fugue = fugueTools().filter((t) => PUBLIC_SCOPES.includes(t.scope)).map((t) => t.name);
  assert.deepEqual([...FUGUE_PUBLIC_TOOLS].sort(), fugue.sort());
  const repertoire = repertoireManifest("0.0.0").tools.filter((t) => PUBLIC_SCOPES.includes(t.required_scope)).map((t) => t.name);
  assert.deepEqual([...REPERTOIRE_PUBLIC_TOOLS].sort(), repertoire.sort());
  assert.deepEqual([...PUBLIC_TOOLS].sort(), [...ownManifest("0.0.0").tools.map((t) => t.name), ...echo, ...TONIC_TOOLS, ...fugue, ...repertoire].sort());
  assert.ok(OWNER_TOOLS.includes(OWNER_TOOL));
});

test("given the honest world before any publish, every Tonic check passes and tonic.profile reports no staging Profile published", async () => {
  const r = await run(fakeWorld());
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.match(line(r.text, "tonic.profile-version"), / - WARNING: no staging Profile published/);
});

test("security: given a published Profile, the check reports its version and never the answer's text", async () => {
  const r = await run(fakeWorld({ tonicVersion: VERSION }));
  assert.equal(r.code, 0, r.text);
  assert.match(line(r.text, "tonic.profile-version"), new RegExp(`staging Profile version ${VERSION}$`));
  for (const part of [TONIC_ANSWER_MARK, "Robin Example"]) assert.ok(!r.all.includes(part), part);
});

for (const [misbehave, id] of [
  ["tonic-scope-unlisted", "tonic.scope-advertised"],
  ["tonic-tools-missing", "tonic.tools-listed"],
  ["private-tool-listed", "tonic.tools-listed"],
  ["tonic-other-error", "tonic.profile-version"],
  ["tonic-bad-version", "tonic.profile-version"],
  ["unknown-tool-answered", "tonic.unknown-tool"],
  ["owner-tool-answered", "tonic.owner-tools-hidden"],
]) {
  test(`security: given a world where ${misbehave}, ${id} fails and the report names it`, async () => {
    const r = await run(fakeWorld({ misbehave }));
    assert.equal(r.code, 1, r.text);
    assert.match(line(r.text, id), /^live-check: FAIL /, r.text);
    assert.ok(!r.all.includes("kv unavailable"), "an error's text never reaches the report");
  });
}

test("budget: on a deploy's run (no Sign-in mail allowed), only the no-token check runs, and no sign-in is sent", async () => {
  const w = fakeWorld();
  const r = await run(w, { over: {} });
  assert.equal(r.code, 0, r.text);
  assert.ok(ok(r.text, "tonic.scope-advertised"), r.text);
  for (const id of IDS.slice(1)) assert.match(line(r.text, id), / - none deployed$/, id);
  assert.ok(!w.seen.some((q) => new URL(q.url).pathname.startsWith("/oauth/")));
});

test("budget: two Sign-in mails a run: the Tonic, Cadence and Fermata checks share one sign-in; the attack chain (FER-0006) asks for the other", async () => {
  const w = fakeWorld();
  const r = await run(w, { select: "without-need:workers-dev" });
  assert.equal(r.code, 0, r.text);
  for (const id of [...IDS, "cadence.echo-end-to-end", "fermata.sign-in-replay"]) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.equal(w.signInMails(), 2, "more than two Sign-in mails were made");
});

test("given Tonic not deployed, every Tonic check has nothing to target", async () => {
  const components = { ...DEPLOYED, components: DEPLOYED.components.filter((c) => c !== "motif-tonic") };
  const r = await run(fakeWorld(), { components });
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.match(line(r.text, id), / - none deployed$/, id);
});
