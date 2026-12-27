// REP-0007 PR 3: the live Repertoire suite (development/live/repertoire).
// After every staging deploy, repertoire.scope-advertised checks without a
// token that Cadence's and Fermata's metadata list repertoire:read. On a run
// that may send a Sign-in mail, the token checks share the run's one
// sign-in, a Visitor's Public Grant: the Tool list, a curation Tool's
// unknown-Tool error, the same for what the Owner's agents hand Lessons in
// with (REP-0004), the seed's public Lesson read with its framing line, a
// search that finds only Lessons a Visitor may read (B24), the Theme list in
// the order the public seed Lessons give (REP-0014), and the
// Owner-only seed Lesson answering as a missing id. Each passes against the
// honest fake world and fails, naming itself, against a world wrong in
// exactly one way; Lesson text never reaches the report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runLive } from "../../../../live/lib/main.mjs";
import { CURATION_TOOL, HAND_IN_CALLS, LIBRARY_FRAMING, MISSING_ID, REPERTOIRE_PUBLIC_TOOLS, SEED, SEED_THEMES } from "../../../../live/repertoire/index.mjs";
import { PUBLIC_TOOLS } from "../../../../live/tonic/index.mjs";
import { PUBLIC_SCOPES } from "../../../../live/fermata/scenarios.mjs";
import { stagingSeed } from "../../../../live/repertoire/staging-seed/seed.mjs";
import { repertoireManifest } from "../../../../../edge/workers/motif-repertoire/src/domain/manifest.ts";
import { fakeWorld, vars, sink, WORKERS_DEV, STAGING_COMPONENTS, REPERTOIRE_ANSWER_MARK } from "./fake.mjs";

const DEPLOYED = { components: [...STAGING_COMPONENTS.components, "motif-repertoire", "mail-capture"], stagingOnly: [], held: [] };
const MOTIFS = ["echo", "tonic", "repertoire"];
const MAIL = { POLYPHONY_LIVE_SIGN_IN_MAIL: "1" };
const IDS = ["repertoire.scope-advertised", "repertoire.tools-listed", "repertoire.curation-hidden", "repertoire.hand-in-hidden", "repertoire.read-public", "repertoire.search-lessons", "repertoire.themes-listed", "repertoire.owner-only-hidden"];

async function run(world, { over = MAIL, components = DEPLOYED, select = "component:repertoire" } = {}) {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", select], vars: vars({ ...WORKERS_DEV, ...over }), fetch: world.fetch, io: s.io, components });
  return { code, text: s.out.stdout.join("\n"), all: s.all() };
}
const world = (opts = {}) => fakeWorld({ motifs: MOTIFS, ...opts });
const line = (text, id) => text.split("\n").find((l) => l.startsWith(`live-check: ok ${id}:`) || l.startsWith(`live-check: FAIL ${id}:`)) ?? "";
const ok = (text, id) => line(text, id).startsWith(`live-check: ok ${id}:`);

test("given Repertoire's manifest, the reading Tools are exactly its Tools with a Public Scope, and the curation Tool called needs repertoire:curate; every one is in the Tonic check's Public set", () => {
  const tools = repertoireManifest("0.0.0").tools.map((t) => ({ name: t.name, scope: t.required_scope }));
  assert.deepEqual([...REPERTOIRE_PUBLIC_TOOLS].sort(), tools.filter((t) => PUBLIC_SCOPES.includes(t.scope)).map((t) => t.name).sort());
  assert.equal(tools.find((t) => t.name === CURATION_TOOL)?.scope, "repertoire:curate", "the curation Tool the nightly calls is a curation Tool");
  assert.equal(repertoireManifest("0.0.0").tools.find((t) => t.name === CURATION_TOOL)?.annotations?.readOnlyHint, true, "and it only reads");
  for (const t of REPERTOIRE_PUBLIC_TOOLS) assert.ok(PUBLIC_TOOLS.includes(t), t);
});

test("given Repertoire's manifest where handing in is open, the Tools the live check calls are the ones that need repertoire:propose, with arguments that could store nothing (REP-0004)", () => {
  const tools = repertoireManifest("0.0.0", true).tools.filter((t) => t.required_scope === "repertoire:propose");
  assert.deepEqual(HAND_IN_CALLS.map(([name]) => name).sort(), tools.map((t) => t.name).sort());
  for (const [name, args] of HAND_IN_CALLS) assert.deepEqual(Object.keys(args), tools.find((t) => t.name === name).input_schema.required, name);
  assert.equal(HAND_IN_CALLS.find(([name]) => name === "repertoire.propose")[1].proposal, "{}", "a Proposal with no member is refused");
});

test("given the staging seed, the ids the live checks use are its Lessons': the first public, the second the Owner's alone, the third public and superseding the first", () => {
  const seed = stagingSeed();
  assert.deepEqual(seed.map((l) => l.id), [SEED.superseded, SEED.ownerOnly, SEED.current]);
  assert.deepEqual(seed.map((l) => l.indexed.audience), ["public", "owner", "public"]);
  assert.deepEqual(seed[2].indexed.supersedes, [SEED.superseded]);
  assert.ok(seed.every((l) => l.indexed.search_text.toLowerCase().includes("sample")), "every seeded Lesson holds the search word");
  assert.ok(!seed.some((l) => l.id === MISSING_ID));
});

test("given the staging seed, the Themes the live check expects are its public Lessons', most used first, and its config lists them the other way round, so a list read from config alone fails", () => {
  const count = new Map();
  for (const l of stagingSeed().filter((x) => x.indexed.audience === "public")) for (const t of l.indexed.themes) count.set(t, (count.get(t) ?? 0) + 1);
  assert.equal(new Set(count.values()).size, count.size, "no two are used equally, so the order is the counts' alone");
  assert.deepEqual([...count].sort((a, b) => b[1] - a[1]).map(([t]) => t), [...SEED_THEMES]);
  const config = JSON.parse(readFileSync(new URL("../../../../live/repertoire/staging-seed/config.json", import.meta.url), "utf8"));
  assert.deepEqual(config.themes, [...SEED_THEMES].reverse());
});

test("given repertoire-core, the framing line the checks expect is its LIBRARY_FRAMING", () => {
  const src = readFileSync(new URL("../../../../../crates/repertoire-core/src/framing.rs", import.meta.url), "utf8");
  assert.equal(/pub const LIBRARY_FRAMING: &str = "([^"]+)";/.exec(src)?.[1], LIBRARY_FRAMING);
});

test("given the honest world with the seed, every Repertoire check passes", async () => {
  const r = await run(world());
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.match(line(r.text, "repertoire.search-lessons"), /2 of the seed's 2 public ones/);
});

test("security: Lesson text never reaches the report", async () => {
  const r = await run(world());
  assert.equal(r.code, 0, r.text);
  assert.ok(!r.all.includes(REPERTOIRE_ANSWER_MARK));
});

for (const [misbehave, id] of [
  ["repertoire-scope-unlisted", "repertoire.scope-advertised"],
  ["repertoire-tools-missing", "repertoire.tools-listed"],
  ["repertoire-curation-listed", "repertoire.tools-listed"],
  ["repertoire-curation-answered", "repertoire.curation-hidden"],
  ["repertoire-curation-other-code", "repertoire.curation-hidden"],
  ["repertoire-hand-in-listed", "repertoire.tools-listed"],
  ["repertoire-propose-answered", "repertoire.hand-in-hidden"],
  ["repertoire-my-proposals-answered", "repertoire.hand-in-hidden"],
  ["repertoire-hand-in-told-apart", "repertoire.hand-in-hidden"],
  ["repertoire-unknown-tool-answered", "repertoire.hand-in-hidden"],
  ["repertoire-read-fails", "repertoire.read-public"],
  ["repertoire-read-unframed", "repertoire.read-public"],
  ["repertoire-read-other", "repertoire.read-public"],
  ["repertoire-search-empty", "repertoire.search-lessons"],
  ["repertoire-search-unframed", "repertoire.search-lessons"],
  ["repertoire-search-owner-only", "repertoire.search-lessons"],
  ["repertoire-search-owner-only-text", "repertoire.search-lessons"],
  ["repertoire-search-proposal", "repertoire.search-lessons"],
  ["repertoire-themes-not-a-list", "repertoire.themes-listed"],
  ["repertoire-themes-from-config", "repertoire.themes-listed"],
  ["repertoire-themes-missing", "repertoire.themes-listed"],
  ["repertoire-themes-twice", "repertoire.themes-listed"],
  ["repertoire-owner-only-read", "repertoire.owner-only-hidden"],
  ["repertoire-not-found-differs", "repertoire.owner-only-hidden"],
]) {
  test(`security: given a world where ${misbehave}, ${id} fails and the report names it`, async () => {
    const r = await run(world({ misbehave }));
    assert.equal(r.code, 1, r.text);
    assert.match(line(r.text, id), /^live-check: FAIL /, r.text);
    assert.ok(!r.all.includes(REPERTOIRE_ANSWER_MARK), "answer text never reaches the report");
  });
}

test("budget: on a deploy's run (no Sign-in mail allowed), only the no-token check runs, and no sign-in is sent", async () => {
  const w = world();
  const r = await run(w, { over: {} });
  assert.equal(r.code, 0, r.text);
  assert.ok(ok(r.text, "repertoire.scope-advertised"), r.text);
  for (const id of IDS.slice(1)) assert.match(line(r.text, id), / - none deployed$/, id);
  assert.ok(!w.seen.some((q) => new URL(q.url).pathname.startsWith("/oauth/")));
});

test("budget: the Repertoire, Tonic, Cadence and Fermata checks share one sign-in; the attack chain asks for the other", async () => {
  const w = world();
  const r = await run(w, { select: "without-need:workers-dev" });
  assert.equal(r.code, 0, r.text);
  for (const id of [...IDS, "tonic.tools-listed", "cadence.echo-end-to-end", "fermata.sign-in-replay"]) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.equal(w.signInMails(), 2, "more than two Sign-in mails were made");
});

test("given Repertoire not deployed (production, or held), every Repertoire check has nothing to target", async () => {
  const r = await run(fakeWorld(), { components: { ...STAGING_COMPONENTS, components: [...STAGING_COMPONENTS.components, "mail-capture"] } });
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.match(line(r.text, id), / - none deployed$/, id);
});
